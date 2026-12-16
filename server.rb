#!/usr/bin/env ruby
require 'webrick'
require 'json'
require 'zlib'
require 'digest'
require 'stringio'
require 'time'
require_relative 'db/database'

ROOT = File.expand_path(__dir__)
PORT = (ENV['PORT'] || 4173).to_i
BIND_HOST = ENV['HOST'] || '0.0.0.0'
DB = NmgDatabase.new
MAX_BODY_BYTES = 7_500_000

MIME_TYPES = WEBrick::HTTPUtils::DefaultMimeTypes.merge(
  'js' => 'application/javascript; charset=utf-8',
  'mjs' => 'application/javascript; charset=utf-8',
  'css' => 'text/css; charset=utf-8',
  'html' => 'text/html; charset=utf-8',
  'webmanifest' => 'application/manifest+json; charset=utf-8',
  'svg' => 'image/svg+xml',
  'jpg' => 'image/jpeg',
  'jpeg' => 'image/jpeg',
  'png' => 'image/png',
  'webp' => 'image/webp',
  'json' => 'application/json; charset=utf-8'
)

class PayloadTooLargeError < StandardError; end

# WEBrick's ProcHandler only routes GET/POST; enable PUT and DELETE for the REST API.
module WEBrick
  module HTTPServlet
    class ProcHandler
      alias do_PUT do_GET
      alias do_DELETE do_GET
    end
  end
end

def parse_json_body(req)
  return {} if req.body.nil? || req.body.strip.empty?
  raise PayloadTooLargeError if req.body.bytesize > MAX_BODY_BYTES
  parsed = JSON.parse(req.body)
  parsed.is_a?(Hash) ? parsed : {}
rescue JSON::ParserError
  {}
end

def read_cookie_token(req)
  cookie = req.cookies.find { |c| c.name == 'nmg_session' }
  return cookie.value if cookie && !cookie.value.empty?
  auth = req['Authorization'] || ''
  auth.start_with?('Bearer ') ? auth.sub('Bearer ', '').strip : nil
end

CSP_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'".freeze

def apply_security_headers(req, res)
  res['Strict-Transport-Security'] = 'max-age=31536000' if request_is_https?(req)
  res['X-Frame-Options'] = 'DENY'
  res['Referrer-Policy'] = 'strict-origin-when-cross-origin'
  res['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
  res['Content-Security-Policy'] = CSP_POLICY
  res['X-Content-Type-Options'] = 'nosniff'
end

def json_res(req, res, status, payload)
  res.status = status
  res['Content-Type'] = 'application/json; charset=utf-8'
  res['Cache-Control'] = 'no-store'
  apply_security_headers(req, res)
  res.body = JSON.generate(payload)
end

def request_is_https?(req)
  req['X-Forwarded-Proto'].to_s.downcase == 'https' || ENV['FORCE_HTTPS'] == '1'
end

def valid_same_origin_mutation?(req)
  return true unless %w[POST PUT DELETE].include?(req.request_method)

  sfs = req['Sec-Fetch-Site'].to_s.strip.downcase
  return false if sfs == 'cross-site'

  origin = req['Origin'].to_s.strip
  return true if origin.empty?

  uri = URI.parse(origin)
  return false if uri.host.nil? || uri.host.empty?

  expected_host = (req['X-Forwarded-Host'] || req['Host']).to_s.split(',').first.to_s.strip.downcase
  return false if expected_host.empty?

  origin_host = uri.host.downcase
  default_port = (uri.scheme == 'http' && uri.port == 80) || (uri.scheme == 'https' && uri.port == 443)
  origin_host_port = uri.port && !default_port ? "#{origin_host}:#{uri.port}" : origin_host

  origin_host_port == expected_host || origin_host == expected_host
rescue URI::InvalidURIError
  false
end

def set_session_cookie(req, res, token)
  secure_flag = request_is_https?(req) ? '; Secure' : ''
  res['Set-Cookie'] = "nmg_session=#{token}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax#{secure_flag}"
end

def clear_session_cookie(req, res)
  secure_flag = request_is_https?(req) ? '; Secure' : ''
  res['Set-Cookie'] = "nmg_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax#{secure_flag}"
end

class LoginRateLimiter
  WINDOW_SECONDS = 15 * 60
  MAX_PER_PAIR = 5
  MAX_PER_IP = 20
  MAX_PER_EMAIL_GLOBAL = 30
  LOOPBACK_IPS = %w[127.0.0.1 ::1 ::ffff:127.0.0.1].freeze

  def initialize
    @mutex = Mutex.new
    @pair_failures = Hash.new { |h, k| h[k] = [] }
    @email_failures = Hash.new { |h, k| h[k] = [] }
    @ip_failures = Hash.new { |h, k| h[k] = [] }
  end

  def enforce_ip_limit?(key_ip)
    return false if key_ip.empty?
    return false if ENV['TRUST_PROXY'] != '1' && LOOPBACK_IPS.include?(key_ip)
    true
  end

  def blocked?(ip, email)
    now = Time.now.to_f
    cutoff = now - WINDOW_SECONDS
    key_email = email.to_s.strip.downcase
    key_ip = ip.to_s.strip

    @mutex.synchronize do
      if enforce_ip_limit?(key_ip)
        prune_map!(@ip_failures, key_ip, cutoff)
        return true if @ip_failures[key_ip].length >= MAX_PER_IP
      end

      unless key_email.empty?
        pair_key = "#{key_email}|#{key_ip}"
        prune_map!(@pair_failures, pair_key, cutoff)
        return true if @pair_failures[pair_key].length >= MAX_PER_PAIR

        prune_map!(@email_failures, key_email, cutoff)
        return true if @email_failures[key_email].length >= MAX_PER_EMAIL_GLOBAL
      end
      false
    end
  end

  def record_failure(ip, email)
    now = Time.now.to_f
    cutoff = now - WINDOW_SECONDS
    key_email = email.to_s.strip.downcase
    key_ip = ip.to_s.strip

    @mutex.synchronize do
      if enforce_ip_limit?(key_ip)
        prune_map!(@ip_failures, key_ip, cutoff)
        @ip_failures[key_ip] << now
      end
      unless key_email.empty?
        pair_key = "#{key_email}|#{key_ip}"
        prune_map!(@pair_failures, pair_key, cutoff)
        @pair_failures[pair_key] << now

        prune_map!(@email_failures, key_email, cutoff)
        @email_failures[key_email] << now
      end
    end
  end

  def clear_success(ip, email)
    key_email = email.to_s.strip.downcase
    key_ip = ip.to_s.strip
    return if key_email.empty?

    @mutex.synchronize do
      @pair_failures.delete("#{key_email}|#{key_ip}")
    end
  end

  def clear_identifier!(identifier)
    key_id = identifier.to_s.strip.downcase
    return if key_id.empty?

    @mutex.synchronize do
      @email_failures.delete(key_id)
      @pair_failures.delete_if { |k, _| k.start_with?("#{key_id}|") }
    end
  end

  private

  def prune_map!(map, key, cutoff)
    return unless map.key?(key)
    map[key].reject! { |ts| ts < cutoff }
    map.delete(key) if map[key].empty?
  end
end

LOGIN_LIMITER = LoginRateLimiter.new

class IpActionRateLimiter
  WINDOW_SECONDS = 15 * 60
  MAX_PER_IP = 10
  LOOPBACK_IPS = %w[127.0.0.1 ::1 ::ffff:127.0.0.1].freeze

  def initialize(max_per_ip: MAX_PER_IP)
    @max_per_ip = max_per_ip
    @mutex = Mutex.new
    @attempts = Hash.new { |h, k| h[k] = [] }
  end

  def enforce_ip_limit?(key_ip)
    return false if key_ip.empty?
    return false if ENV['TRUST_PROXY'] != '1' && LOOPBACK_IPS.include?(key_ip)
    true
  end

  def blocked?(action, ip)
    key_ip = ip.to_s.strip
    return false unless enforce_ip_limit?(key_ip)
    now = Time.now.to_f
    cutoff = now - WINDOW_SECONDS
    key = "#{action}|#{key_ip}"
    @mutex.synchronize do
      prune_map!(@attempts, key, cutoff)
      @attempts[key].length >= @max_per_ip
    end
  end

  def record(action, ip)
    key_ip = ip.to_s.strip
    return unless enforce_ip_limit?(key_ip)
    now = Time.now.to_f
    cutoff = now - WINDOW_SECONDS
    key = "#{action}|#{key_ip}"
    @mutex.synchronize do
      prune_map!(@attempts, key, cutoff)
      @attempts[key] << now
    end
  end

  private

  def prune_map!(map, key, cutoff)
    return unless map.key?(key)
    map[key].reject! { |ts| ts < cutoff }
    map.delete(key) if map[key].empty?
  end
end

AUTH_ACTION_LIMITER = IpActionRateLimiter.new(max_per_ip: 10)

def client_ip_for(req)
  if ENV['TRUST_PROXY'] == '1'
    cf_ip = req['CF-Connecting-IP'].to_s.strip
    return cf_ip unless cf_ip.empty?
    if req['X-Forwarded-For']
      proxy_added = req['X-Forwarded-For'].split(',').last.to_s.strip
      return proxy_added unless proxy_added.empty?
    end
  end
  req.peeraddr ? req.peeraddr[3].to_s : 'unknown'
rescue StandardError
  'unknown'
end

ASSETS_ROOT = File.join(ROOT, 'assets').freeze
SRC_ROOT = File.join(ROOT, 'src').freeze
EXACT_STATIC_FILES = {
  '/' => File.join(ROOT, 'index.html'),
  '/index.html' => File.join(ROOT, 'index.html'),
  '/styles.css' => File.join(ROOT, 'styles.css'),
  '/sw.js' => File.join(ROOT, 'sw.js'),
  '/sw-register.js' => File.join(ROOT, 'sw-register.js'),
  '/manifest.webmanifest' => File.join(ROOT, 'manifest.webmanifest')
}.freeze
UPLOAD_FILENAME_REGEX = /\Apost-[0-9a-f]{12}\.(jpg|jpeg|png|webp)\z/.freeze

def plain_not_found(req, res)
  res.status = 404
  res['Content-Type'] = 'text/plain; charset=utf-8'
  res['Cache-Control'] = 'no-store'
  apply_security_headers(req, res)
  res.body = '404 Not Found'
end

def resolve_allowed_static_file(req_path)
  return nil if req_path.nil? || req_path.include?("\0") || req_path.include?('..')
  return EXACT_STATIC_FILES[req_path] if EXACT_STATIC_FILES.key?(req_path)

  if req_path =~ /\A\/assets\/[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp|svg|ico)\z/
    candidate = File.expand_path(req_path.sub(%r{\A/}, ''), ROOT)
    return candidate if candidate.start_with?("#{ASSETS_ROOT}/")
  elsif req_path =~ /\A\/src\/[A-Za-z0-9._\/-]+\.(js|mjs)\z/
    candidate = File.expand_path(req_path.sub(%r{\A/}, ''), ROOT)
    return candidate if candidate.start_with?("#{SRC_ROOT}/")
  end

  nil
end

server = WEBrick::HTTPServer.new(
  Port: PORT,
  BindAddress: BIND_HOST,
  MimeTypes: MIME_TYPES,
  DoNotReverseLookup: true,
  AccessLog: [],
  Logger: WEBrick::Log.new($stdout, WEBrick::Log::INFO)
)

server.mount_proc('/favicon.ico') do |req, res|
  apply_security_headers(req, res)
  logo_path = File.join(ASSETS_ROOT, 'icon-192.png')
  if File.file?(logo_path)
    res.status = 200
    res['Content-Type'] = 'image/png'
    res['Cache-Control'] = 'public, max-age=86400'
    res.body = req.request_method == 'HEAD' ? '' : File.binread(logo_path)
  else
    res.status = 204
    res.body = ''
  end
end

server.mount_proc('/uploads') do |req, res|
  unless %w[GET HEAD].include?(req.request_method)
    res.status = 405
    res['Content-Type'] = 'text/plain; charset=utf-8'
    apply_security_headers(req, res)
    res.body = 'Method Not Allowed'
    next
  end

  token = read_cookie_token(req)
  current_user = DB.user_by_token(token)
  if current_user.nil?
    json_res(req, res, 401, { error: 'Tu sesión expiró. Inicia sesión nuevamente.' })
    next
  elsif current_user['status'] != 'approved'
    json_res(req, res, 403, { error: 'Esta cuenta no cuenta con autorización activa.' })
    next
  end

  rel_name = req.path.sub(%r{\A/uploads/?}, '')
  unless UPLOAD_FILENAME_REGEX.match?(rel_name)
    plain_not_found(req, res)
    next
  end

  uploads_base = File.expand_path(DB.uploads_dir_path)
  full_path = File.expand_path(rel_name, uploads_base)
  unless full_path.start_with?("#{uploads_base}/") && File.file?(full_path)
    plain_not_found(req, res)
    next
  end

  ext = File.extname(full_path).delete('.').downcase
  res.status = 200
  res['Content-Type'] = MIME_TYPES[ext] || 'application/octet-stream'
  res['Cache-Control'] = 'private, max-age=3600'
  apply_security_headers(req, res)
  res.body = req.request_method == 'HEAD' ? '' : File.binread(full_path)
end

server.mount_proc('/') do |req, res|
  unless %w[GET HEAD].include?(req.request_method)
    res.status = 405
    res['Content-Type'] = 'text/plain; charset=utf-8'
    apply_security_headers(req, res)
    res.body = 'Method Not Allowed'
    next
  end

  file_path = resolve_allowed_static_file(req.path)
  unless file_path && File.file?(file_path)
    plain_not_found(req, res)
    next
  end

  ext = File.extname(file_path).delete('.').downcase
  raw = File.binread(file_path)
  stat = File.stat(file_path)
  compressible = %w[js mjs css html json webmanifest svg].include?(ext)
  accepts_gzip = req['Accept-Encoding'].to_s.downcase.include?('gzip')
  use_gzip = compressible && accepts_gzip

  etag = "\"#{Digest::SHA256.hexdigest(raw)[0, 16]}#{use_gzip ? '-gz' : ''}\""
  last_mod = stat.mtime.utc.httpdate

  res['ETag'] = etag
  res['Last-Modified'] = last_mod
  res['Vary'] = 'Accept-Encoding' if compressible
  res['Cache-Control'] = req.path.start_with?('/assets/') ? 'public, max-age=86400' : 'no-cache'
  apply_security_headers(req, res)

  if_none_match = req['If-None-Match'].to_s.strip
  etag_matched = !if_none_match.empty? && (
    if_none_match == '*' ||
    if_none_match.split(',').any? { |tag| tag.strip.sub(/\AW\//, '') == etag }
  )

  ims_matched = false
  if if_none_match.empty? && req['If-Modified-Since']
    begin
      ims_time = Time.httpdate(req['If-Modified-Since'])
      ims_matched = stat.mtime.to_i <= ims_time.to_i
    rescue ArgumentError
      ims_matched = false
    end
  end

  if etag_matched || ims_matched
    res.status = 304
    res.body = ''
    next
  end

  res.status = 200
  res['Content-Type'] = MIME_TYPES[ext] || 'application/octet-stream'
  if req.request_method == 'HEAD'
    res.body = ''
  elsif use_gzip
    io = StringIO.new
    gz = Zlib::GzipWriter.new(io)
    gz.write(raw)
    gz.close
    res['Content-Encoding'] = 'gzip'
    res.body = io.string
  else
    res.body = raw
  end
end

server.mount_proc('/api') do |req, res|
  DB.ensure_daily_backup
  path = req.path.sub(%r{\A/api}, '')
  method = req.request_method
  token = read_cookie_token(req)
  current_user = DB.user_by_token(token)
  is_coach = DB.approved_coach?(current_user)

  begin
    unless valid_same_origin_mutation?(req)
      json_res(req, res, 403, { error: 'Origen no autorizado.' })
      next
    end

    if method == 'GET' && path == '/health'
      json_res(req, res, 200, DB.public_health_check)

    elsif method == 'GET' && path == '/admin/health'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      json_res(req, res, 200, DB.health_check)

    elsif method == 'GET' && path == '/me'
      if current_user
        json_res(req, res, 200, { authenticated: true, state: DB.build_state_for(current_user) })
      else
        json_res(req, res, 200, { authenticated: false, user: nil, settings: DB.get_public_club_settings })
      end

    elsif method == 'POST' && path == '/auth/login'
      body = parse_json_body(req)
      ip = client_ip_for(req)
      raw_id = (body['email'] || body['phone'] || body['identifier']).to_s.strip
      login_id = DB.normalize_login_key(raw_id)
      if LOGIN_LIMITER.blocked?(ip, login_id)
        json_res(req, res, 429, { error: 'Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.' })
        next
      end

      user = DB.authenticate(raw_id, body['password'])
      if user
        LOGIN_LIMITER.clear_success(ip, login_id)
        tok = DB.create_token(user[:id])
        set_session_cookie(req, res, tok)
        full_user = DB.user_by_token(tok)
        json_res(req, res, 200, { authenticated: true, state: DB.build_state_for(full_user) })
      else
        LOGIN_LIMITER.record_failure(ip, login_id)
        json_res(req, res, 401, { error: 'WhatsApp/correo o contraseña incorrectos.' })
      end

    elsif method == 'POST' && path == '/auth/register'
      ip = client_ip_for(req)
      if AUTH_ACTION_LIMITER.blocked?('register', ip)
        json_res(req, res, 429, { error: 'Demasiados intentos de registro. Espera 15 minutos antes de volver a intentar.' })
        next
      end
      AUTH_ACTION_LIMITER.record('register', ip)
      body = parse_json_body(req)
      result = DB.register_user(body)
      if result[:error]
        json_res(req, res, 400, { error: result[:error] })
      else
        u = result[:user]
        tok = DB.create_token(u['id'])
        set_session_cookie(req, res, tok)
        json_res(req, res, 201, { authenticated: true, state: DB.build_state_for(u) })
      end

    elsif method == 'POST' && path == '/auth/forgot-password'
      ip = client_ip_for(req)
      if AUTH_ACTION_LIMITER.blocked?('forgot', ip)
        json_res(req, res, 429, { error: 'Demasiadas solicitudes de recuperación. Espera 15 minutos antes de volver a intentar.' })
        next
      end
      AUTH_ACTION_LIMITER.record('forgot', ip)
      body = parse_json_body(req)
      result = DB.request_password_reset(body['email'] || body['phone'] || body['identifier'], body['phone'])
      next json_res(req, res, 400, { error: result[:error] }) if result[:error]
      json_res(req, res, 200, { ok: true })

    elsif method == 'POST' && path == '/auth/logout'
      DB.delete_token(token)
      clear_session_cookie(req, res)
      json_res(req, res, 200, { ok: true })

    elsif current_user.nil?
      json_res(req, res, 401, { error: 'Tu sesión expiró. Inicia sesión nuevamente.' })

    elsif current_user['status'] == 'rejected'
      json_res(req, res, 403, { error: 'Esta cuenta no cuenta con autorización activa.' })

    elsif method == 'POST' && path == '/account/password'
      body = parse_json_body(req)
      result = DB.change_password(current_user['id'], body['currentPassword'], body['newPassword'], token)
      next json_res(req, res, 400, { error: result[:error] }) if result[:error]
      json_res(req, res, 200, { ok: true })

    elsif current_user['status'] != 'approved'
      json_res(req, res, 403, { error: 'Tu cuenta está pendiente de aprobación por el entrenador.' })

    elsif method == 'POST' && path == '/settings'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.update_club_settings(parse_json_body(req))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'GET' && path == '/admin/backup'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      res.status = 200
      res['Content-Type'] = 'application/x-sqlite3'
      res['Content-Disposition'] = "attachment; filename=\"nmg-academy-backup-#{Time.now.strftime('%Y%m%d')}.sqlite\""
      apply_security_headers(req, res)
      res.body = DB.create_backup_snapshot

    elsif method == 'POST' && path =~ %r{\A/registrations/([^/]+)/status\z}
      next json_res(req, res, 403, { error: 'Acción reservada para maestros autorizados.' }) unless is_coach
      uid = Regexp.last_match(1)
      body = parse_json_body(req)
      result = DB.update_registration_status(uid, body['status'], body['category'], body['plan'], body['existingPlayerId'])
      next json_res(req, res, 400, { error: result[:error] }) if result.is_a?(Hash) && result[:error]
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/registrations/([^/]+)/reset-password\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      result = DB.admin_reset_user_password(Regexp.last_match(1), body['newPassword'])
      next json_res(req, res, 400, { error: result[:error] }) if result[:error]
      LOGIN_LIMITER.clear_identifier!(DB.normalize_login_key(result[:phone]))
      LOGIN_LIMITER.clear_identifier!(DB.normalize_login_key(result[:email]))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/registrations/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      result = DB.delete_user_account(current_user['id'], Regexp.last_match(1))
      next json_res(req, res, 400, { error: result[:error] }) if result[:error]
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/parent/children'
      result = DB.parent_add_child(current_user, parse_json_body(req))
      next json_res(req, res, 400, { error: result[:error] }) if result[:error]
      json_res(req, res, 201, { playerId: result[:playerId], state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/posts'
      body = parse_json_body(req)
      result = DB.create_post(current_user, body)
      if result[:error]
        json_res(req, res, 400, { error: result[:error] })
      else
        json_res(req, res, 201, { state: DB.build_state_for(current_user) })
      end

    elsif method == 'POST' && path =~ %r{\A/posts/([^/]+)/react\z}
      post_id = Regexp.last_match(1)
      body = parse_json_body(req)
      DB.toggle_reaction(current_user, post_id, body['key'])
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/posts/([^/]+)/comment\z}
      post_id = Regexp.last_match(1)
      body = parse_json_body(req)
      DB.add_comment(current_user, post_id, body['body'])
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/posts/([^/]+)/vote\z}
      post_id = Regexp.last_match(1)
      body = parse_json_body(req)
      DB.vote_poll(current_user, post_id, body['optionId'])
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/posts/([^/]+)/pin\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados pueden fijar avisos.' }) unless is_coach
      DB.toggle_pin_post(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/posts/([^/]+)/comments/([^/]+)\z}
      deleted = DB.delete_comment(current_user, Regexp.last_match(1), Regexp.last_match(2))
      next json_res(req, res, 403, { error: 'No tienes permiso para eliminar este comentario.' }) unless deleted
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/posts/([^/]+)\z}
      deleted = DB.delete_post(current_user, Regexp.last_match(1))
      next json_res(req, res, 403, { error: 'No tienes permiso para eliminar esta publicación.' }) unless deleted
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/sessions'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      sid = DB.create_session(current_user, parse_json_body(req))
      json_res(req, res, 201, { sessionId: sid, state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/sessions/([^/]+)/status\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      result = DB.update_session_status(Regexp.last_match(1), body['status'])
      next json_res(req, res, 400, { error: result[:error] }) if result.is_a?(Hash) && result[:error]
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/sessions/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.delete_session(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/sessions/([^/]+)/rollcall\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      generated = DB.save_roll_call(Regexp.last_match(1), body['records'] || {}, body['autoBillDropIns'] != false)
      json_res(req, res, 200, { generatedCharges: generated, state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/sessions/([^/]+)/rsvp\z}
      body = parse_json_body(req)
      ok = DB.set_rsvp(current_user, Regexp.last_match(1), body['playerId'], body['rsvp'], body['note'])
      next json_res(req, res, 403, { error: 'No autorizado para este jugador.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/payments/agenda-toggle'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      ok = DB.toggle_player_payment_agenda(body['playerId'], body)
      next json_res(req, res, 400, { error: 'No se pudo actualizar el pago del alumno.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/payments/agenda-phone'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      ok = DB.update_player_agenda_meta(body['playerId'], body)
      next json_res(req, res, 400, { error: 'No se pudo guardar el contacto.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/payments/agenda-reset'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      count = DB.reset_payment_agenda_cycle(parse_json_body(req))
      json_res(req, res, 200, { count: count, state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/payments/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.delete_payment(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/payments'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      res_charge = DB.create_charge(parse_json_body(req))
      next json_res(req, res, 400, { error: res_charge[:error] }) if res_charge[:error]
      json_res(req, res, 201, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/payments/bulk'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      count = DB.create_bulk_charges(parse_json_body(req))
      json_res(req, res, 201, { count: count, state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/payments/([^/]+)/record\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      body = parse_json_body(req)
      ok = DB.record_payment(Regexp.last_match(1), body['amount'], body['method'])
      next json_res(req, res, 400, { error: 'Monto inválido o cargo inexistente.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/payments/([^/]+)/waive\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.waive_payment(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/payments/([^/]+)/remind\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.remind_payment(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/players'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      b = parse_json_body(req)
      pid = DB.insert_player(
        name: b['name'],
        category: b['category'],
        position: b['position'],
        level: b['level'],
        plan: b['plan'],
        guardian_name: b['guardianName'],
        guardian_phone: b['guardianPhone'],
        guardian_user_id: b['guardianUserId'].to_s.strip.empty? ? nil : b['guardianUserId'].to_s.strip,
        medical_notes: b['medicalNotes'],
        birth_date: b['birthDate'],
        jersey: b['jersey']
      )
      next json_res(req, res, 400, { error: 'Ingresa un nombre válido.' }) unless pid
      json_res(req, res, 201, { state: DB.build_state_for(current_user) })

    elsif method == 'PUT' && path =~ %r{\A/players/([^/]+)/self-profile\z}
      ok = DB.update_own_player_profile(current_user, Regexp.last_match(1), parse_json_body(req))
      next json_res(req, res, 403, { error: 'No autorizado para editar este perfil.' }) unless ok
      full_user = DB.user_by_token(token)
      json_res(req, res, 200, { state: DB.build_state_for(full_user) })

    elsif method == 'PUT' && path =~ %r{\A/players/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      ok = DB.update_player(Regexp.last_match(1), parse_json_body(req))
      next json_res(req, res, 404, { error: 'Jugador no encontrado.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/players/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.delete_player(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/players/([^/]+)/evaluate\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      b = parse_json_body(req)
      DB.evaluate_player(current_user, Regexp.last_match(1), b['skills'] || {}, b['coachNote'])
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path == '/tournaments'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      tid = DB.create_tournament(parse_json_body(req))
      next json_res(req, res, 400, { error: 'Ingresa el nombre del torneo.' }) unless tid
      json_res(req, res, 201, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/tournaments/([^/]+)/matches\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      mid = DB.create_match(Regexp.last_match(1), parse_json_body(req))
      next json_res(req, res, 400, { error: 'Ingresa el nombre del equipo rival.' }) unless mid
      json_res(req, res, 201, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/tournaments/([^/]+)/callup\z}
      b = parse_json_body(req)
      ok = DB.set_callup(current_user, Regexp.last_match(1), b['playerId'], b['status'])
      next json_res(req, res, 403, { error: 'No autorizado.' }) unless ok
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'POST' && path =~ %r{\A/tournaments/[^/]+/matches/([^/]+)/score\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      b = parse_json_body(req)
      DB.update_match_score(Regexp.last_match(1), b['nmgScore'], b['rivalScore'])
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'DELETE' && path =~ %r{\A/tournaments/([^/]+)/matches/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.delete_match(Regexp.last_match(2))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    elsif method == 'GET' && path == '/push/vapid-public-key'
      json_res(req, res, 200, { publicKey: DB.vapid_public_key })

    elsif method == 'POST' && path == '/push/subscribe'
      b = parse_json_body(req)
      ok = DB.save_push_subscription(current_user['id'], b['subscription'] || b, req['user-agent'])
      next json_res(req, res, 400, { error: 'Suscripción inválida.' }) unless ok
      json_res(req, res, 200, { ok: true })

    elsif method == 'POST' && path == '/push/unsubscribe'
      b = parse_json_body(req)
      DB.delete_push_subscription(current_user['id'], b['endpoint'])
      json_res(req, res, 200, { ok: true })

    elsif method == 'POST' && path == '/push/test'
      result = DB.send_test_push(current_user['id'])
      json_res(req, res, 200, result)

    elsif method == 'GET' && path == '/push/history'
      json_res(req, res, 200, { history: DB.list_push_history })

    elsif method == 'POST' && path == '/push/broadcast'
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      b = parse_json_body(req)
      res_data = DB.broadcast_push_notification(current_user, b['title'], b['body'])
      next json_res(req, res, 400, { error: res_data[:error] }) if res_data[:error]
      json_res(req, res, 200, res_data)

    elsif method == 'DELETE' && path =~ %r{\A/tournaments/([^/]+)\z}
      next json_res(req, res, 403, { error: 'Solo maestros autorizados.' }) unless is_coach
      DB.delete_tournament(Regexp.last_match(1))
      json_res(req, res, 200, { state: DB.build_state_for(current_user) })

    else
      json_res(req, res, 404, { error: 'Ruta API no encontrada.' })
    end
  rescue PayloadTooLargeError
    json_res(req, res, 413, { error: 'El archivo adjunto supera el límite permitido (5 MB).' })
  rescue StandardError => e
    warn e.full_message
    json_res(req, res, 500, { error: 'Error interno del servidor.' })
  end
end

trap('INT') { server.shutdown }
trap('TERM') { server.shutdown }

unless ENV['NMG_DISABLE_PUSH'] == '1'
  Thread.new do
    loop do
      begin
        DB.process_scheduled_push_reminders!
      rescue StandardError => e
        warn "[NMG Push Scheduler] #{e.message}"
      end
      sleep 600
    end
  end
end

puts "NMG Academy Fullstack Server running at http://127.0.0.1:#{PORT} (SQLite: #{NmgDatabase::DB_PATH})"
server.start

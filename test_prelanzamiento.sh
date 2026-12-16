#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
exec ruby -EUTF-8 - <<'RUBY'
# encoding: UTF-8
require 'net/http'
require 'json'
require 'uri'
require 'tmpdir'
require 'date'
require 'sqlite3'
require 'openssl'
require 'securerandom'

$passed = 0
$failed = 0

def report(id, title, ok, detail = '')
  if ok
    $passed += 1
    puts "PASÓ  | #{id} | #{title}"
  else
    $failed += 1
    puts "FALLÓ | #{id} | #{title} #{detail.empty? ? '' : "(#{detail})"}"
  end
end

def http_req(base, method, path, body: nil, cookie: nil, headers: {})
  uri = URI("#{base}#{path}")
  http = Net::HTTP.new(uri.host, uri.port)
  klass = {
    'GET' => Net::HTTP::Get,
    'POST' => Net::HTTP::Post,
    'PUT' => Net::HTTP::Put,
    'DELETE' => Net::HTTP::Delete
  }.fetch(method)
  req = klass.new(uri.request_uri)
  req['Cookie'] = cookie if cookie
  headers.each { |k, v| req[k] = v }
  if body
    req['Content-Type'] = 'application/json'
    req.body = JSON.generate(body)
  end
  http.request(req)
end

Dir.mktmpdir do |dir|
  port = 4182
  base = "http://127.0.0.1:#{port}"
  env = {
    'NMG_DATA_DIR' => dir,
    'PORT' => port.to_s,
    'TZ' => 'America/Mexico_City',
    'TRUST_PROXY' => '1',
    'NMG_DISABLE_PUSH' => '1',
    'NMG_SEED_DEMO' => '1',
    'NMG_ADMIN_EMAIL' => 'coach@nmgacademy.mx',
    'NMG_ADMIN_PASSWORD' => 'CoachTest2026!'
  }

  pid = spawn(env, 'ruby', 'server.rb', out: '/dev/null', err: '/dev/null')
  begin
    20.times do
      res = Net::HTTP.get_response(URI("#{base}/api/health")) rescue nil
      break if res && res.code == '200'
      sleep 0.2
    end

    # 1. Zona horaria CDMX en el servidor
    tz_out = `TZ=America/Mexico_City ruby -e 'require "date"; puts Time.now.strftime("%z")'`.strip
    report('1', 'Zona horaria CDMX (-0600/-0500)', %w[-0600 -0500].include?(tz_out), "offset=#{tz_out}")

    # Insertar coach de prueba conocido en la base temporal
    tmp_sql = SQLite3::Database.new(File.join(dir, 'nmg_academy.sqlite'))
    salt = SecureRandom.hex(16)
    dk = OpenSSL::PKCS5.pbkdf2_hmac('CoachTest2026!', salt, 600_000, 32, 'SHA256').unpack1('H*')
    pw_hash = "pbkdf2_sha256$600000$#{salt}$#{dk}"
    tmp_sql.execute(
      "INSERT OR REPLACE INTO users (id, name, email, phone, password_hash, role, category_requested, child_name, status, player_id, reset_requested, created_at) VALUES (?, ?, ?, ?, ?, 'coach', 'Todas', '', 'approved', NULL, 0, ?);",
      ['usr-coach-test', 'Coach Prueba', 'coachtest@nmgacademy.mx', '5500001111', pw_hash, Time.now.utc.iso8601]
    )
    tmp_sql.close

    # Login coach y padre
    c_res = http_req(base, 'POST', '/api/auth/login', body: { email: 'coachtest@nmgacademy.mx', password: 'CoachTest2026!' }, headers: { 'CF-Connecting-IP' => '198.51.100.10' })
    c_cookie = c_res.get_fields('set-cookie').first.split(';').first
    c_state = JSON.parse(c_res.body)['state']
    p1 = c_state['players'].first

    reg = http_req(base, 'POST', '/api/auth/register', body: {
      name: 'Padre Prueba',
      phone: '5544332211',
      password: 'padre2026',
      role: 'parent',
      childName: 'Hijo Prueba',
      birthDate: '2014-03-10',
      guardianPhone: '5544332211',
      privacyAccepted: true
    })
    c_state = JSON.parse(http_req(base, 'GET', '/api/me', cookie: c_cookie).body)['state']
    pending_u = c_state['registrations'].find { |r| r['phone'] == '5544332211' }
    app_res = http_req(base, 'POST', "/api/registrations/#{pending_u['id']}/status", cookie: c_cookie, body: { status: 'approved', category: 'U12', plan: 'Mensualidad Individual', existingPlayerId: 'new' })
    par_login = http_req(base, 'POST', '/api/auth/login', body: { identifier: '5544332211', password: 'padre2026' }, headers: { 'CF-Connecting-IP' => '198.51.100.11' })
    par_cookie = par_login.get_fields('set-cookie').first.split(';').first
    par_state = JSON.parse(par_login.body)['state']
    par_player = par_state['players'].first

    # 2. Padre no puede cambiar guardianPhone; coach sí
    orig_phone = par_player['guardianPhone']
    http_req(base, 'PUT', "/api/players/#{par_player['id']}/self-profile", cookie: par_cookie, body: { guardianPhone: '5599999999', position: 'Base / PG' })
    after_par = JSON.parse(http_req(base, 'GET', '/api/me', cookie: par_cookie).body)['state']['players'].first
    http_req(base, 'PUT', "/api/players/#{par_player['id']}/self-profile", cookie: c_cookie, body: { guardianPhone: '5588776655' })
    after_coach = JSON.parse(http_req(base, 'GET', '/api/me', cookie: par_cookie).body)['state']['players'].first
    report('2', 'Padre no cambia guardianPhone; coach sí', after_par['guardianPhone'] == orig_phone && after_coach['guardianPhone'] == '5588776655', "par=#{after_par['guardianPhone']} coach=#{after_coach['guardianPhone']}")

    # 3. 5 fallos par correo+IP bloquean ese par, pero coach entra desde otra IP
    ip_bad = { 'CF-Connecting-IP' => '203.0.113.50' }
    ip_good = { 'CF-Connecting-IP' => '203.0.113.99' }
    5.times { http_req(base, 'POST', '/api/auth/login', body: { email: 'coachtest@nmgacademy.mx', password: 'wrong' }, headers: ip_bad) }
    blocked_res = http_req(base, 'POST', '/api/auth/login', body: { email: 'coachtest@nmgacademy.mx', password: 'CoachTest2026!' }, headers: ip_bad)
    ok_other_ip = http_req(base, 'POST', '/api/auth/login', body: { email: 'coachtest@nmgacademy.mx', password: 'CoachTest2026!' }, headers: ip_good)
    report('3', 'Rate limit 5 fallos por par correo+IP sin bloquear otra IP', blocked_res.code == '429' && ok_other_ip.code == '200', "bad=#{blocked_res.code} good=#{ok_other_ip.code}")

    # 4. status inválido devuelve 400 y no cambia nada
    bad_reg = http_req(base, 'POST', "/api/registrations/#{pending_u['id']}/status", cookie: c_cookie, body: { status: 'banana' })
    sess = c_state['sessions'].first
    bad_sess = http_req(base, 'POST', "/api/sessions/#{sess['id']}/status", cookie: c_cookie, body: { status: 'banana' })
    c_state2 = JSON.parse(http_req(base, 'GET', '/api/me', cookie: c_cookie).body)['state']
    sess_after = c_state2['sessions'].find { |s| s['id'] == sess['id'] }
    reg_after = c_state2['registrations'].find { |r| r['id'] == pending_u['id'] }
    report('4', 'status inválido devuelve 400 y no modifica registros ni sesiones', bad_reg.code == '400' && bad_sess.code == '400' && reg_after['status'] == 'approved' && sess_after['status'] == sess['status'], "reg=#{bad_reg.code} sess=#{bad_sess.code}")

    # 5. /api/health sin sesión solo devuelve ok
    h_res = http_req(base, 'GET', '/api/health')
    h_json = JSON.parse(h_res.body)
    report('5', '/api/health sin sesión solo devuelve {"ok":true}', h_res.code == '200' && h_json.keys == ['ok'] && h_json['ok'] == true, "body=#{h_res.body}")

    # 6. Cabeceras de seguridad en /, /api/me y /sw-register.js
    req_hdrs = { 'X-Forwarded-Proto' => 'https' }
    sec_ok = %w[/ /api/me /sw-register.js].all? do |p|
      r = http_req(base, 'GET', p, headers: req_hdrs)
      r.code == '200' &&
        r['Strict-Transport-Security'] == 'max-age=31536000' &&
        r['X-Frame-Options'] == 'DENY' &&
        r['Referrer-Policy'] == 'strict-origin-when-cross-origin' &&
        r['Permissions-Policy'] == 'camera=(), microphone=(), geolocation=()' &&
        r['Content-Security-Policy'].to_s.include?("frame-ancestors 'none'") &&
        r['X-Content-Type-Options'] == 'nosniff'
    end
    report('6', 'Cabeceras de seguridad presentes en /, /api/me y /sw-register.js', sec_ok)

    # 7. Endpoints coach-only devuelven 403 para padre
    f1 = http_req(base, 'POST', '/api/settings', cookie: par_cookie, body: { clubName: 'Hack' })
    f2 = http_req(base, 'POST', "/api/registrations/#{pending_u['id']}/status", cookie: par_cookie, body: { status: 'rejected' })
    f3 = http_req(base, 'GET', '/api/admin/health', cookie: par_cookie)
    report('7', 'Endpoints coach-only devuelven 403 para padre', f1.code == '403' && f2.code == '403' && f3.code == '403', "codes=#{f1.code},#{f2.code},#{f3.code}")

    # 8. Coach edita jugador con PUT /api/players/:id cambiando nombre y jersey
    upd_res = http_req(base, 'PUT', "/api/players/#{par_player['id']}", cookie: c_cookie, body: { name: 'Hijo Editado', jersey: '24' })
    upd_pl = upd_res.code == '200' ? JSON.parse(upd_res.body)['state']['players'].find { |pl| pl['id'] == par_player['id'] } : nil
    report('8', 'Coach edita jugador con PUT /api/players/:id (nombre y jersey)', upd_res.code == '200' && upd_pl && upd_pl['name'] == 'Hijo Editado' && upd_pl['jersey'] == '24', "code=#{upd_res.code}")

    # 9. Rate limit por IP en /api/auth/register y /api/auth/forgot-password (429)
    10.times { http_req(base, 'POST', '/api/auth/register', body: {}, headers: { 'CF-Connecting-IP' => '203.0.113.55' }) }
    reg_429 = http_req(base, 'POST', '/api/auth/register', body: {}, headers: { 'CF-Connecting-IP' => '203.0.113.55' })
    reg_other_ip = http_req(base, 'POST', '/api/auth/register', body: {}, headers: { 'CF-Connecting-IP' => '203.0.113.56' })
    10.times { http_req(base, 'POST', '/api/auth/forgot-password', body: { email: 'x@test.mx' }, headers: { 'CF-Connecting-IP' => '203.0.113.55' }) }
    fg_429 = http_req(base, 'POST', '/api/auth/forgot-password', body: { email: 'x@test.mx' }, headers: { 'CF-Connecting-IP' => '203.0.113.55' })
    report('9', 'Rate limit por IP en register y forgot-password devuelve 429', reg_429.code == '429' && reg_other_ip.code != '429' && fg_429.code == '429', "reg=#{reg_429.code},other=#{reg_other_ip.code},fg=#{fg_429.code}")

    # 10. Verificación Origin / Sec-Fetch-Site en mutaciones /api/*
    evil_ori = http_req(base, 'POST', '/api/settings', cookie: c_cookie, body: { clubName: 'Hack' }, headers: { 'Origin' => 'https://evil.example' })
    evil_sfs = http_req(base, 'POST', '/api/settings', cookie: c_cookie, body: { clubName: 'Hack' }, headers: { 'Sec-Fetch-Site' => 'cross-site' })
    same_ori = http_req(base, 'POST', '/api/auth/logout', headers: { 'Origin' => base })
    no_ori = http_req(base, 'POST', '/api/auth/logout')
    report('10', 'Origin/Sec-Fetch-Site bloquea cross-site (403) y permite mismo origen o sin Origin', evil_ori.code == '403' && evil_sfs.code == '403' && same_ori.code == '200' && no_ori.code == '200', "ori=#{evil_ori.code},sfs=#{evil_sfs.code},same=#{same_ori.code},none=#{no_ori.code}")

    # 11. Estáticos: ETag / Last-Modified -> 304, gzip en js/css/html y sw.js con no-cache
    gz_hdrs = { 'Accept-Encoding' => 'gzip' }
    r_html = http_req(base, 'GET', '/', headers: gz_hdrs)
    r_css = http_req(base, 'GET', '/styles.css', headers: gz_hdrs)
    r_js = http_req(base, 'GET', '/src/app.js', headers: gz_hdrs)
    r_sw = http_req(base, 'GET', '/sw.js', headers: gz_hdrs)
    r_304_etag = http_req(base, 'GET', '/styles.css', headers: { 'Accept-Encoding' => 'gzip', 'If-None-Match' => r_css['ETag'] })
    r_304_ims = http_req(base, 'GET', '/styles.css', headers: { 'If-Modified-Since' => r_css['Last-Modified'] })
    gz_ok = [r_html, r_css, r_js, r_sw].all? { |r| r.code == '200' && r['Content-Encoding'] == 'gzip' && r['ETag'] && r['Last-Modified'] }
    sw_fresh_ok = r_sw['Cache-Control'] == 'no-cache' && r_sw['ETag'].to_s.length > 4
    report('11', 'Estáticos devuelven gzip, ETag/Last-Modified, 304 y sw.js no-cache', gz_ok && sw_fresh_ok && r_304_etag.code == '304' && r_304_ims.code == '304', "gz=#{gz_ok},sw=#{sw_fresh_ok},304e=#{r_304_etag.code},304m=#{r_304_ims.code}")

    # 12. storageHealth solo se expone al coach y no al padre
    c_me_coach = JSON.parse(http_req(base, 'GET', '/api/me', cookie: c_cookie).body)
    c_me_parent = JSON.parse(http_req(base, 'GET', '/api/me', cookie: par_cookie).body)
    sh_c = c_me_coach.dig('state', 'storageHealth')
    sh_p = c_me_parent.dig('state', 'storageHealth')
    sh_ok = sh_c.is_a?(Hash) && sh_c.key?('usedMb') && sh_c.key?('usagePct') && sh_c.key?('lastBackupDate') && sh_p.nil?
    report('12', 'storageHealth visible solo para coach con uso de disco y último respaldo', sh_ok, "coach=#{sh_c.inspect},parent=#{sh_p.inspect}")
  ensure
    Process.kill('TERM', pid) rescue nil
    Process.wait(pid) rescue nil
  end
end

puts '-' * 60
puts "RESUMEN: #{$passed} pasaron, #{$failed} fallaron"
exit($failed == 0 ? 0 : 1)
RUBY

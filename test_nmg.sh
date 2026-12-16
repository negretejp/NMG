#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
exec ruby -EUTF-8 - <<'RUBY'
# encoding: UTF-8
require 'net/http'
require 'json'
require 'uri'
require 'fileutils'
require 'securerandom'
require 'openssl'
require 'time'
require './db/database'

BASE = ENV['NMG_TEST_URL'] || 'http://127.0.0.1:4173'
DB_DIRECT = NmgDatabase.new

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

def http_req(method, path, body: nil, cookie: nil)
  uri = URI("#{BASE}#{path}")
  http = Net::HTTP.new(uri.host, uri.port)
  klass = {
    'GET' => Net::HTTP::Get,
    'POST' => Net::HTTP::Post,
    'PUT' => Net::HTTP::Put,
    'DELETE' => Net::HTTP::Delete
  }.fetch(method)
  req = klass.new(uri.request_uri)
  req['Content-Type'] = 'application/json' if body
  req['Cookie'] = cookie if cookie
  req.body = JSON.generate(body) if body
  res = http.request(req)
  set_cookie = res.get_fields('set-cookie')&.map { |c| c.split(';').first }&.join('; ')
  parsed = JSON.parse(res.body) rescue { '_raw' => res.body }
  [res.code.to_i, parsed, set_cookie, res['content-type']]
end

cleanup_user_ids = []
cleanup_player_ids = []
cleanup_session_ids = []
cleanup_post_ids = []
cleanup_tokens = []
cleanup_fake_backups = []

begin
  # 1.1 Rutas bloqueadas (404) y estáticos permitidos (200)
  blocked_paths = ['/server.rb', '/db/database.rb', '/db/nmg_academy.sqlite', '/CAMBIOS.md', '/src/../server.rb', '/src/%2e%2e/server.rb']
  blocked_codes = blocked_paths.map { |p| http_req('GET', p)[0] }
  ok_index, = http_req('GET', '/index.html')
  ok_app, = http_req('GET', '/src/app.js')
  report(
    '1.1a',
    'Rutas internas y traversal responden 404; front permitido responde 200',
    blocked_codes.all? { |c| c == 404 } && ok_index == 200 && ok_app == 200,
    "blocked=#{blocked_codes.inspect} index=#{ok_index} app=#{ok_app}"
  )

  # Login Coach para pruebas autenticadas
  c_login, d_login, coach_cookie = http_req('POST', '/api/auth/login', body: { 'email' => 'coach@nmgacademy.mx', 'password' => 'NMG2026!' })

  # 1.1b /uploads/ exige sesión aprobada y bloquea traversal
  png_data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  c_post, d_post = http_req('POST', '/api/posts', body: { 'tag' => 'Entrenamiento', 'body' => 'Test imagen 1.1', 'imageDataUrl' => png_data }, cookie: coach_cookie)
  created_post = (d_post.dig('state', 'posts') || []).find { |x| x['body'] == 'Test imagen 1.1' }
  cleanup_post_ids << created_post['id'] if created_post
  img_url = created_post ? created_post['imageUrl'] : '/uploads/post-000000000000.png'
  c_up_unauth, = http_req('GET', img_url)
  c_up_auth, _, _, ct_up = http_req('GET', img_url, cookie: coach_cookie)
  c_up_trav, = http_req('GET', '/uploads/../nmg_academy.sqlite', cookie: coach_cookie)
  report(
    '1.1b',
    'Uploads sin sesión devuelve 401, con sesión 200 y traversal 404',
    c_post == 201 && c_up_unauth == 401 && c_up_auth == 200 && ct_up == 'image/png' && c_up_trav == 404,
    "unauth=#{c_up_unauth} auth=#{c_up_auth} trav=#{c_up_trav}"
  )

  # C + 1.2 Registro sin aceptar aviso de privacidad -> 400
  c_nopriv, = http_req('POST', '/api/auth/register', body: {
    'name' => 'Laura Ramírez',
    'email' => "nopriv.#{SecureRandom.hex(4)}@test.mx",
    'role' => 'parent',
    'childName' => 'Sofía Ramírez',
    'privacyAccepted' => false,
    'password' => 'ClaveSegura123!'
  })
  report('C', 'Registro sin aceptar aviso de privacidad se rechaza con 400', c_nopriv == 400, "code=#{c_nopriv}")

  # 1.2 Registro de padre con nombre de niño existente (Sofía Ramírez) y mismo nombre de tutora (Laura Ramírez)
  hijack_email = "hijack.#{SecureRandom.hex(4)}@test.mx"
  p1_before = DB_DIRECT.query('SELECT guardian_user_id, medical_notes FROM players WHERE id = ?;', ['p1']).first
  c_reg, d_reg, pending_cookie = http_req('POST', '/api/auth/register', body: {
    'name' => 'Laura Ramírez',
    'email' => hijack_email,
    'phone' => '5500000000',
    'role' => 'parent',
    'category' => 'U14',
    'childName' => 'Sofía Ramírez',
    'medicalNotes' => 'Intento sobrescribir ficha médica',
    'privacyAccepted' => true,
    'privacyVersion' => '2026-12-BORRADOR-v1',
    'password' => 'ClaveSegura123!'
  })
  reg_uid = d_reg.dig('state', 'user', 'id')
  cleanup_user_ids << reg_uid if reg_uid
  p1_after = DB_DIRECT.query('SELECT guardian_user_id, medical_notes FROM players WHERE id = ?;', ['p1']).first
  u_row = DB_DIRECT.query('SELECT status, player_id, privacy_accepted_at, privacy_version FROM users WHERE id = ?;', [reg_uid]).first
  report(
    '1.2a',
    'Registro con nombre de niño/tutor existente queda pending, sin vincular ni tocar jugador',
    c_reg == 201 && u_row && u_row['status'] == 'pending' && u_row['player_id'].nil? &&
      !u_row['privacy_accepted_at'].to_s.empty? && p1_before == p1_after,
    "status=#{u_row && u_row['status']} player_id=#{u_row && u_row['player_id'].inspect}"
  )

  # 1.2b Usuario pendiente no recibe datos en /api/me ni puede ejecutar acciones (403)
  c_me_pend, d_me_pend = http_req('GET', '/api/me', cookie: pending_cookie)
  st_pend = d_me_pend['state'] || {}
  empty_collections = %w[players teamMates leaderboard sessions payments posts tournaments registrations].all? { |k| st_pend[k] == [] }
  c_pend_post, = http_req('POST', '/api/posts', body: { 'body' => 'Intento pendiente' }, cookie: pending_cookie)
  c_pend_child, = http_req('POST', '/api/parent/children', body: { 'name' => 'Hijo Extra' }, cookie: pending_cookie)
  c_pend_upload, = http_req('GET', img_url, cookie: pending_cookie)
  report(
    '1.2b',
    'Usuario pendiente recibe colecciones vacías y 403 en rutas/uploads protegidos',
    c_me_pend == 200 && empty_collections && c_pend_post == 403 && c_pend_child == 403 && c_pend_upload == 403,
    "empty=#{empty_collections} post=#{c_pend_post} child=#{c_pend_child} up=#{c_pend_upload}"
  )

  # 1.4a Expiración de token (>30 días) en user_by_token
  exp_tok = "expired-#{SecureRandom.hex(16)}"
  cleanup_tokens << exp_tok
  old_iso = (Time.now - (31 * 86_400)).utc.iso8601
  DB_DIRECT.exec('INSERT INTO auth_tokens (token, user_id, created_at) VALUES (?, ?, ?);', [exp_tok, 'usr-coach-1', old_iso])
  c_exp, d_exp = http_req('GET', '/api/me', cookie: "nmg_session=#{exp_tok}")
  still_in_db = DB_DIRECT.query('SELECT 1 FROM auth_tokens WHERE token = ?;', [exp_tok])
  report(
    '1.4a',
    'Token vencido (>30 días) es rechazado y eliminado al consultar /api/me',
    c_exp == 200 && d_exp['authenticated'] == false && still_in_db.empty?,
    "auth=#{d_exp['authenticated']} left=#{still_in_db.length}"
  )

  # 1.4b Límite de intentos en login devuelve 429 tras 5 fallos por correo, y loopback sin TRUST_PROXY no bloquea por IP (>20 fallos en correos distintos)
  rl_email = "ratelimit.#{SecureRandom.hex(4)}@test.mx"
  codes_5 = (1..5).map { http_req('POST', '/api/auth/login', body: { 'email' => rl_email, 'password' => 'wrongpass' })[0] }
  code_6, body_6 = http_req('POST', '/api/auth/login', body: { 'email' => rl_email, 'password' => 'wrongpass' })
  distinct_22 = (1..22).map { |i| http_req('POST', '/api/auth/login', body: { 'email' => "loopback.#{i}.#{SecureRandom.hex(3)}@test.mx", 'password' => 'wrongpass' })[0] }
  report(
    '1.4b',
    'Límite de intentos devuelve 429 al 6.º fallo por correo y omite límite por IP en loopback sin TRUST_PROXY',
    codes_5.all? { |c| c == 401 } && code_6 == 429 && body_6['error'].to_s.include?('intentos') && distinct_22.all? { |c| c == 401 },
    "codes5=#{codes_5.inspect} code6=#{code_6} distinct22=#{distinct_22.uniq.inspect}"
  )

  # 1.4c + 1.4d Hash antiguo (20,000 iteraciones) se re-hashea a 600,000 al login + change_password invalida otros tokens
  leg_uid = "usr-leg-#{SecureRandom.hex(4)}"
  cleanup_user_ids << leg_uid
  leg_email = "legacy.#{SecureRandom.hex(4)}@test.mx"
  leg_pw = 'LegacyPass2026!'
  salt = SecureRandom.hex(16)
  leg_dk = OpenSSL::PKCS5.pbkdf2_hmac(leg_pw, salt, 20_000, 32, 'SHA256').unpack1('H*')
  leg_hash = "#{salt}$#{leg_dk}"
  DB_DIRECT.exec(
    'INSERT INTO users (id, name, email, phone, password_hash, role, category_requested, child_name, status, player_id, reset_requested, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?);',
    [leg_uid, 'Alumno Prueba Rehash', leg_email, '5511223344', leg_hash, 'player', 'U14', '', 'pending', nil, Time.now.utc.iso8601]
  )
  c_leg1, _, leg_cookie1 = http_req('POST', '/api/auth/login', body: { 'email' => leg_email, 'password' => leg_pw })
  c_leg2, _, leg_cookie2 = http_req('POST', '/api/auth/login', body: { 'email' => leg_email, 'password' => leg_pw })
  upgraded_row = DB_DIRECT.query('SELECT password_hash FROM users WHERE id = ?;', [leg_uid]).first
  rehashed_ok = upgraded_row && upgraded_row['password_hash'].to_s.start_with?('pbkdf2_sha256$600000$')
  c_chpw, = http_req('POST', '/api/account/password', body: { 'currentPassword' => leg_pw, 'newPassword' => 'NuevaPass2026!' }, cookie: leg_cookie1)
  _, me_tok1 = http_req('GET', '/api/me', cookie: leg_cookie1)
  _, me_tok2 = http_req('GET', '/api/me', cookie: leg_cookie2)
  report(
    '1.4cd',
    'Hash antiguo 20k se re-hashea a 600k en login y change_password invalida demás sesiones',
    c_leg1 == 200 && c_leg2 == 200 && rehashed_ok && c_chpw == 200 && me_tok1['authenticated'] == true && me_tok2['authenticated'] == false,
    "rehashed=#{rehashed_ok} tok1=#{me_tok1['authenticated']} tok2=#{me_tok2['authenticated']}"
  )

  # B + tutor-categoría: Aprobar alumno en U14, verificar nombres completos, teamMates filtrado, skills {tiro, defensa} y categoría bloqueada en self-profile
  c_app, d_app = http_req('POST', "/api/registrations/#{leg_uid}/status", body: {
    'status' => 'approved', 'category' => 'U14', 'plan' => 'Mensualidad Pro', 'existingPlayerId' => 'new'
  }, cookie: coach_cookie)
  approved_u = DB_DIRECT.query('SELECT player_id FROM users WHERE id = ?;', [leg_uid]).first
  leg_pid = approved_u && approved_u['player_id']
  cleanup_player_ids << leg_pid if leg_pid

  _, d_member = http_req('GET', '/api/me', cookie: leg_cookie1)
  st_mem = d_member['state'] || {}
  lb_empty = st_mem['leaderboard'] == []
  mates_cats = (st_mem['teamMates'] || []).map { |m| m['category'] }.uniq

  c_sp, d_sp = http_req('PUT', "/api/players/#{leg_pid}/self-profile", body: { 'category' => 'U18', 'position' => 'Base / PG', 'jersey' => '99' }, cookie: leg_cookie1)
  cat_after_sp = (d_sp.dig('state', 'players') || []).find { |x| x['id'] == leg_pid }&.dig('category')
  report(
    'B+Cat',
    'Privacidad (leaderboard vacío para miembros, teamMates categoría propia) y self-profile no cambia categoría',
    c_app == 200 && lb_empty && mates_cats == ['U14'] && c_sp == 200 && cat_after_sp == 'U14',
    "lb_empty=#{lb_empty} mates_cats=#{mates_cats.inspect} cat_sp=#{cat_after_sp}"
  )

  # A: Pase de lista y asistencia/racha calculadas reales (+ recálculo al borrar sesión)
  _, d_s1 = http_req('POST', '/api/sessions', body: { 'title' => 'Test Asist 1', 'category' => 'U14', 'date' => '2026-12-04', 'time' => '17:00' }, cookie: coach_cookie)
  sid1 = d_s1['sessionId']
  cleanup_session_ids << sid1 if sid1
  _, d_s2 = http_req('POST', '/api/sessions', body: { 'title' => 'Test Asist 2', 'category' => 'U14', 'date' => '2026-12-05', 'time' => '17:00' }, cookie: coach_cookie)
  sid2 = d_s2['sessionId']
  cleanup_session_ids << sid2 if sid2

  http_req('POST', "/api/sessions/#{sid1}/rollcall", body: { 'records' => { leg_pid => 'present' }, 'autoBillDropIns' => false }, cookie: coach_cookie)
  http_req('POST', "/api/sessions/#{sid2}/rollcall", body: { 'records' => { leg_pid => 'absent' }, 'autoBillDropIns' => false }, cookie: coach_cookie)
  pl_after_2 = DB_DIRECT.query('SELECT attendance_rate, streak FROM players WHERE id = ?;', [leg_pid]).first

  http_req('DELETE', "/api/sessions/#{sid2}", cookie: coach_cookie)
  cleanup_session_ids.delete(sid2)
  pl_after_del = DB_DIRECT.query('SELECT attendance_rate, streak FROM players WHERE id = ?;', [leg_pid]).first
  report(
    'A',
    'Cálculo real de asistencia y racha al guardar lista (50%, racha 0) y al borrar sesión (100%, racha 1)',
    pl_after_2 && pl_after_2['attendance_rate'].to_i == 50 && pl_after_2['streak'].to_i == 0 &&
      pl_after_del && pl_after_del['attendance_rate'].to_i == 100 && pl_after_del['streak'].to_i == 1,
    "after2=#{pl_after_2.inspect} after_del=#{pl_after_del.inspect}"
  )

  # 2.2 + 3: Folios únicos y endpoints de comprobantes eliminados (404)
  folios = (1..30).map { DB_DIRECT.generate_unique_folio }
  c_rep_rm, = http_req('POST', '/api/payments/PAY-201/report', body: { 'reference' => '123' }, cookie: coach_cookie)
  c_rej_rm, = http_req('POST', '/api/payments/PAY-201/reject-proof', body: { 'reason' => 'x' }, cookie: coach_cookie)
  report(
    '2.2+3',
    'Folios generados sin duplicados y endpoints de comprobantes (/report y /reject-proof) eliminados (404)',
    folios.uniq.length == 30 && c_rep_rm == 404 && c_rej_rm == 404,
    "uniq=#{folios.uniq.length} rep=#{c_rep_rm} rej=#{c_rej_rm}"
  )

  # 2.1 + 2.3: Respaldo diario con SQLite3::Backup (máx 14) y migraciones idempotentes (correr 2 veces sin duplicar)
  DB_DIRECT.ensure_daily_backup(Date.today)
  today_bak = File.join(DB_DIRECT.backups_dir_path, "nmg-academy-#{Date.today.strftime('%Y-%m-%d')}.sqlite")
  bak_exists = File.file?(today_bak) && File.size(today_bak) > 0
  bak_ok = false
  if bak_exists
    chk_db = SQLite3::Database.new(today_bak)
    bak_ok = (chk_db.get_first_value('PRAGMA integrity_check;') == 'ok')
    chk_db.close
  end

  # Simular 16 respaldos antiguos para probar poda a 14
  existing_baks = Dir.glob(File.join(DB_DIRECT.backups_dir_path, 'nmg-academy-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].sqlite'))
  (1..16).each do |i|
    fake = File.join(DB_DIRECT.backups_dir_path, format('nmg-academy-1999-01-%02d.sqlite', i))
    unless File.exist?(fake)
      File.write(fake, 'test')
      cleanup_fake_backups << fake
    end
  end
  DB_DIRECT.prune_old_backups
  after_prune_count = Dir.glob(File.join(DB_DIRECT.backups_dir_path, 'nmg-academy-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].sqlite')).length

  pays_before_mig = DB_DIRECT.query('SELECT COUNT(*) AS c FROM payments;').first['c'].to_i
  DB_DIRECT.send(:run_migrations)
  DB_DIRECT.send(:run_migrations)
  pays_after_mig = DB_DIRECT.query('SELECT COUNT(*) AS c FROM payments;').first['c'].to_i

  report(
    '2.1+2.3',
    'Respaldo diario SQLite3::Backup íntegro, rotación a 14 archivos y migraciones idempotentes x2',
    bak_exists && bak_ok && after_prune_count <= 14 && pays_before_mig == pays_after_mig,
    "bak_ok=#{bak_ok} pruned=#{after_prune_count} pays=#{pays_before_mig}->#{pays_after_mig}"
  )

ensure
  cleanup_fake_backups.each { |f| File.delete(f) if File.exist?(f) }
  DB_DIRECT.ensure_daily_backup(Date.today)
  cleanup_tokens.each { |t| DB_DIRECT.delete_token(t) rescue nil }
  cleanup_session_ids.each { |sid| DB_DIRECT.delete_session(sid) rescue nil }
  cleanup_post_ids.each do |pid|
    row = DB_DIRECT.query('SELECT image_url FROM posts WHERE id = ?;', [pid]).first rescue nil
    if row && row['image_url'].to_s.start_with?('/uploads/')
      f = File.join(DB_DIRECT.uploads_dir_path, File.basename(row['image_url']))
      File.delete(f) if File.exist?(f)
    end
    DB_DIRECT.exec('DELETE FROM post_comments WHERE post_id = ?;', [pid]) rescue nil
    DB_DIRECT.exec('DELETE FROM post_reactions WHERE post_id = ?;', [pid]) rescue nil
    DB_DIRECT.exec('DELETE FROM posts WHERE id = ?;', [pid]) rescue nil
  end
  cleanup_player_ids.each { |pid| DB_DIRECT.delete_player(pid) rescue nil }
  cleanup_user_ids.each do |uid|
    DB_DIRECT.exec('DELETE FROM auth_tokens WHERE user_id = ?;', [uid]) rescue nil
    DB_DIRECT.exec('DELETE FROM users WHERE id = ?;', [uid]) rescue nil
  end
  DB_DIRECT.close rescue nil
end

puts "------------------------------------------------------------"
puts "RESUMEN: #{$passed} pasaron, #{$failed} fallaron"
exit($failed == 0 ? 0 : 1)
RUBY

require 'sqlite3'
require 'monitor'
require 'json'
require 'openssl'
require 'securerandom'
require 'base64'
require 'fileutils'
require 'time'
require 'date'
require_relative 'web_push'

class NmgDatabase
  LEGACY_DB_PATH = File.expand_path('nmg_academy.sqlite', __dir__)
  LEGACY_UPLOADS_DIR = File.expand_path('../uploads', __dir__)
  DATA_DIR = if ENV['NMG_DATA_DIR'] && !ENV['NMG_DATA_DIR'].strip.empty?
               File.expand_path(ENV['NMG_DATA_DIR'].strip)
             else
               File.expand_path('../../nmg-academy-data', __dir__)
             end
  DB_PATH = File.join(DATA_DIR, 'nmg_academy.sqlite')
  UPLOADS_DIR = File.join(DATA_DIR, 'uploads')
  BACKUPS_DIR = File.join(DATA_DIR, 'backups')
  VALID_CATEGORIES = %w[U10 U12 U14 U16 U18].freeze
  ASSIGNABLE_CATEGORIES = (VALID_CATEGORIES + ['Por definir']).freeze
  EMAIL_REGEX = /\A[^@\s]+@[^@\s]+\.[^@\s]+\z/.freeze
  SKILL_KEYS = %w[drible tiro pases defensa fisico decisiones].freeze
  PBKDF2_ITERATIONS = 600_000
  LEGACY_PBKDF2_ITERATIONS = 20_000
  TOKEN_TTL_SECONDS = 90 * 86_400
  MAX_DAILY_BACKUPS = 14
  PRIVACY_NOTICE_VERSION = '2026-12-v1'

  SPANISH_DAYS = %w[Dom Lun Mar Mié Jue Vie Sáb].freeze
  SPANISH_MONTHS = [nil, 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'].freeze
  SPANISH_FULL_MONTHS = [nil, 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'].freeze

  DEFAULT_SETTINGS = {
    'clubName' => 'NMG Academy',
    'legalName' => '',
    'privacyAddress' => '',
    'privacyEmail' => '',
    'bankName' => 'BBVA México',
    'clabe' => '012180015542990123',
    'monthlyFee' => '400',
    'siblingDiscount' => '100',
    'dropInFee' => '0',
    'clubWhatsapp' => '5541002200',
    'venues' => 'Cancha Deportivo Sedena Huizachal, Gimnasio Norte'
  }.freeze

  def initialize
    @lock = Monitor.new
    @last_backup_date = nil
    FileUtils.mkdir_p(File.dirname(DB_PATH))
    FileUtils.mkdir_p(UPLOADS_DIR)
    FileUtils.mkdir_p(BACKUPS_DIR)
    bootstrap_data_dir_copy
    open_connection
    setup_schema
    run_migrations
    seed_if_empty
    ensure_default_coaches!
    ensure_default_settings
    sync_sibling_discounts!
    exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!
    ensure_recurring_sessions!
    cleanup_expired_tokens
    ensure_daily_backup
  end

  def db_file_path
    DB_PATH
  end

  def uploads_dir_path
    UPLOADS_DIR
  end

  def backups_dir_path
    BACKUPS_DIR
  end

  def data_dir_path
    DATA_DIR
  end

  def close
    @lock.synchronize do
      if @db && !@db.closed?
        @db.close
      end
    end
  end

  def open_connection
    @db = SQLite3::Database.new(DB_PATH)
    @db.results_as_hash = true
    @db.busy_timeout = 5000
    @db.execute('PRAGMA journal_mode = WAL;')
    @db.execute('PRAGMA synchronous = NORMAL;')
    @db.execute('PRAGMA foreign_keys = ON;')
  end

  def bootstrap_data_dir_copy
    if !File.exist?(DB_PATH) && File.exist?(LEGACY_DB_PATH) && File.expand_path(DB_PATH) != File.expand_path(LEGACY_DB_PATH)
      src_db = nil
      dst_db = nil
      begin
        src_db = SQLite3::Database.new(LEGACY_DB_PATH)
        dst_db = SQLite3::Database.new(DB_PATH)
        b = SQLite3::Backup.new(dst_db, 'main', src_db, 'main')
        b.step(-1)
        b.finish
      rescue StandardError
        FileUtils.cp(LEGACY_DB_PATH, DB_PATH) unless File.exist?(DB_PATH)
      ensure
        dst_db.close if dst_db && !dst_db.closed?
        src_db.close if src_db && !src_db.closed?
      end
    end

    if Dir.exist?(LEGACY_UPLOADS_DIR) && File.expand_path(UPLOADS_DIR) != File.expand_path(LEGACY_UPLOADS_DIR)
      Dir.children(LEGACY_UPLOADS_DIR).each do |entry|
        next unless entry =~ /\Apost-[0-9a-f]{12}\.(jpg|jpeg|png|webp)\z/
        src_f = File.join(LEGACY_UPLOADS_DIR, entry)
        dst_f = File.join(UPLOADS_DIR, entry)
        FileUtils.cp(src_f, dst_f) if File.file?(src_f) && !File.exist?(dst_f)
      end
    end
  end

  def backup_database_to(dest_path)
    @lock.synchronize do
      FileUtils.mkdir_p(File.dirname(dest_path))
      tmp_path = "#{dest_path}.tmp-#{SecureRandom.hex(4)}"
      dst_db = nil
      begin
        dst_db = SQLite3::Database.new(tmp_db_file = tmp_path)
        b = SQLite3::Backup.new(dst_db, 'main', @db, 'main')
        b.step(-1)
        b.finish
        dst_db.close
        FileUtils.mv(tmp_db_file, dest_path)
      ensure
        dst_db.close if dst_db && !dst_db.closed?
        File.delete(tmp_path) if File.exist?(tmp_path)
      end
    end
    dest_path
  end

  def ensure_daily_backup(for_date = Date.today)
    date_str = for_date.strftime('%Y-%m-%d')
    return false if @last_backup_date == date_str

    @lock.synchronize do
      return false if @last_backup_date == date_str
      FileUtils.mkdir_p(BACKUPS_DIR)
      target = File.join(BACKUPS_DIR, "nmg-academy-#{date_str}.sqlite")
      backup_database_to(target) unless File.exist?(target) && File.size(target) > 0
      prune_old_backups
      @last_backup_date = date_str
      true
    end
  rescue StandardError => e
    warn "Aviso respaldo diario: #{e.message}"
    false
  end

  def prune_old_backups
    files = Dir.glob(File.join(BACKUPS_DIR, 'nmg-academy-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].sqlite')).sort
    excess = files.length - MAX_DAILY_BACKUPS
    return unless excess > 0
    files.first(excess).each do |old_file|
      File.delete(old_file) if File.exist?(old_file)
    end
  end

  def create_backup_snapshot
    tmp_file = File.join(BACKUPS_DIR, "snapshot-#{SecureRandom.hex(6)}.sqlite")
    begin
      backup_database_to(tmp_file)
      File.binread(tmp_file)
    ensure
      File.delete(tmp_file) if File.exist?(tmp_file)
    end
  end

  def with_transaction
    @lock.synchronize do
      if @db.transaction_active?
        yield
      else
        result = nil
        @db.transaction(:immediate) { result = yield }
        result
      end
    end
  end

  def sql_str(val)
    return 'NULL' if val.nil?
    clean = val.to_s.delete("\u0000")
    "'#{clean.gsub("'", "''")}'"
  end

  def clamp_int(val, min, max, fallback = min)
    num = Integer(val)
    [[num, min].max, max].min
  rescue ArgumentError, TypeError
    fallback
  end

  def normalize_bind_params(params)
    Array(params).map do |v|
      if v.is_a?(String) && !v.is_a?(SQLite3::Blob) && v.encoding == Encoding::ASCII_8BIT
        v.dup.force_encoding(Encoding::UTF_8)
      else
        v
      end
    end
  end

  def query(sql, params = [])
    @lock.synchronize do
      bound = normalize_bind_params(params)
      rows = bound.empty? ? @db.execute(sql) : @db.execute(sql, bound)
      rows.map do |r|
        if r.is_a?(Hash)
          clean = {}
          r.each { |k, v| clean[k] = v if k.is_a?(String) }
          clean
        else
          r
        end
      end
    end
  end

  def exec(sql, params = [])
    @lock.synchronize do
      bound = normalize_bind_params(params)
      if bound.empty? && sql.to_s.strip.scan(/;/).length > 1
        @db.execute_batch(sql)
      elsif bound.empty?
        @db.execute(sql)
      else
        @db.execute(sql, bound)
      end
      true
    end
  end

  def generate_unique_folio
    @lock.synchronize do
      25.times do
        candidate = "NMG-#{rand(100_000..999_999)}"
        exists = query('SELECT 1 FROM payments WHERE folio = ? LIMIT 1;', [candidate])
        return candidate if exists.empty?
      end
      "NMG-#{SecureRandom.random_number(9_000_000) + 1_000_000}"
    end
  end

  def approved_coach?(user)
    !user.nil? && user['role'] == 'coach' && user['status'] == 'approved'
  end

  def can_manage_player?(user, player_id)
    return false if user.nil? || player_id.to_s.empty?
    return true if approved_coach?(user)
    allowed_player_ids_for(user).include?(player_id.to_s)
  end

  def hash_password(password, salt = nil, iterations = PBKDF2_ITERATIONS)
    salt ||= SecureRandom.hex(16)
    iters = iterations.to_i > 0 ? iterations.to_i : PBKDF2_ITERATIONS
    dk = OpenSSL::PKCS5.pbkdf2_hmac(password.to_s, salt, iters, 32, 'SHA256').unpack1('H*')
    "pbkdf2_sha256$#{iters}$#{salt}$#{dk}"
  end

  def verify_password(password, stored)
    return false if stored.nil? || !stored.include?('$')
    if stored.start_with?('pbkdf2_sha256$')
      parts = stored.split('$', 4)
      return false unless parts.length == 4
      iters = parts[1].to_i
      return false if iters <= 0
      salt = parts[2]
      expected = parts[3]
      actual = OpenSSL::PKCS5.pbkdf2_hmac(password.to_s, salt, iters, 32, 'SHA256').unpack1('H*')
      secure_compare(actual, expected)
    else
      salt, expected = stored.split('$', 2)
      return false if salt.nil? || expected.nil?
      actual = OpenSSL::PKCS5.pbkdf2_hmac(password.to_s, salt, LEGACY_PBKDF2_ITERATIONS, 32, 'SHA256').unpack1('H*')
      secure_compare(actual, expected)
    end
  end

  def needs_rehash?(stored)
    return true if stored.nil? || !stored.start_with?('pbkdf2_sha256$')
    parts = stored.split('$', 4)
    return true unless parts.length == 4
    parts[1].to_i < PBKDF2_ITERATIONS
  end

  def secure_compare(a, b)
    return false unless a.bytesize == b.bytesize
    l = a.unpack('C*')
    res = 0
    b.each_byte { |byte| res |= byte ^ l.shift }
    res == 0
  end

  def cached_integrity_ok?
    now = Time.now.to_f
    @lock.synchronize do
      if @health_cache_at && (now - @health_cache_at) < 600 && !@health_cache_ok.nil?
        return @health_cache_ok
      end
      integrity = query('PRAGMA integrity_check;').first
      @health_cache_ok = !!(integrity && integrity['integrity_check'] == 'ok')
      @health_cache_at = now
      @health_cache_ok
    end
  end

  def public_health_check
    { ok: cached_integrity_ok? }
  end

  def health_check
    users_count = query('SELECT COUNT(*) AS c FROM users;').first['c'].to_i
    players_count = query('SELECT COUNT(*) AS c FROM players;').first['c'].to_i
    {
      ok: cached_integrity_ok?,
      dbSizeBytes: File.exist?(DB_PATH) ? File.size(DB_PATH) : 0,
      usersCount: users_count,
      playersCount: players_count,
      storageHealth: storage_health_summary
    }
  end

  def storage_health_summary
    quota_mb = (ENV['NMG_DISK_QUOTA_MB'] || '1024').to_f
    quota_mb = 1024.0 if quota_mb <= 0
    used_bytes = Dir.glob(File.join(DATA_DIR, '**', '*')).sum { |f| File.file?(f) ? File.size(f) : 0 }
    used_mb = (used_bytes / (1024.0 * 1024.0)).round(1)
    usage_pct = ((used_mb / quota_mb) * 100.0).round(1)
    latest_backup = Dir.glob(File.join(BACKUPS_DIR, 'nmg-academy-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].sqlite')).sort.last
    last_backup_date = latest_backup ? File.basename(latest_backup)[/(\d{4}-\d{2}-\d{2})/, 1] : nil
    {
      usedMb: used_mb,
      quotaMb: quota_mb.round(0),
      usagePct: usage_pct,
      warnHighUsage: usage_pct >= 80.0,
      lastBackupDate: last_backup_date
    }
  end

  # ================= CLUB SETTINGS =================
  def get_club_settings
    rows = query('SELECT key, value FROM club_settings;')
    map = DEFAULT_SETTINGS.dup
    rows.each { |r| map[r['key']] = r['value'] }
    monthly_fee = clamp_int(map['monthlyFee'], 0, 500_000, 400)
    sibling_discount = clamp_int(map['siblingDiscount'], 0, 500_000, 100)
    {
      clubName: map['clubName'],
      legalName: map['legalName'],
      privacyAddress: map['privacyAddress'].to_s,
      privacyEmail: map['privacyEmail'].to_s,
      bankName: map['bankName'],
      clabe: map['clabe'],
      monthlyFee: monthly_fee,
      siblingDiscount: sibling_discount,
      siblingFee: [monthly_fee - sibling_discount, 0].max,
      dropInFee: 0,
      clubWhatsapp: map['clubWhatsapp'],
      venues: map['venues'].to_s.split(',').map(&:strip).reject(&:empty?)
    }
  end

  def get_public_club_settings
    s = get_club_settings
    {
      clubName: s[:clubName],
      legalName: s[:legalName],
      privacyAddress: s[:privacyAddress],
      privacyEmail: s[:privacyEmail],
      clubWhatsapp: s[:clubWhatsapp],
      venues: s[:venues],
      monthlyFee: s[:monthlyFee],
      siblingDiscount: s[:siblingDiscount],
      siblingFee: s[:siblingFee]
    }
  end

  def update_club_settings(params)
    prev_settings = get_club_settings
    allowed = %w[clubName legalName privacyAddress privacyEmail bankName clabe monthlyFee siblingDiscount clubWhatsapp venues]
    allowed.each do |k|
      next unless params.key?(k)
      val = params[k].is_a?(Array) ? params[k].join(', ') : params[k].to_s.strip[0, 250]
      next if val.empty? && k == 'clubName'
      exec(<<~SQL)
        INSERT INTO club_settings (key, value)
        VALUES (#{sql_str(k)}, #{sql_str(val)})
        ON CONFLICT(key) DO UPDATE SET value = #{sql_str(val)};
      SQL
    end
    sync_sibling_discounts!(prev_settings)
    get_club_settings
  end

  # ================= AUTH & PASSWORD RECOVERY =================
  def create_token(user_id)
    token = SecureRandom.hex(32)
    now = Time.now.utc.iso8601
    exec('INSERT INTO auth_tokens (token, user_id, created_at) VALUES (?, ?, ?);', [token, user_id.to_s, now])
    token
  end

  def delete_token(token)
    return if token.nil? || token.empty?
    exec('DELETE FROM auth_tokens WHERE token = ?;', [token.to_s])
  end

  def user_by_token(token)
    return nil if token.nil? || token.empty?
    rows = query(<<~SQL, [token.to_s])
      SELECT u.id, u.name, u.email, u.phone, u.role, u.category_requested, u.child_name, u.status, u.player_id, u.reset_requested, u.created_at,
             t.created_at AS token_created_at
      FROM auth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token = ?
      LIMIT 1;
    SQL
    row = rows.first
    return nil unless row

    tok_time = Time.parse(row['token_created_at'].to_s) rescue nil
    if tok_time.nil? || tok_time < (Time.now - TOKEN_TTL_SECONDS)
      delete_token(token)
      cleanup_expired_tokens
      return nil
    end

    row.delete('token_created_at')
    row
  end

  def normalize_login_key(identifier)
    raw = identifier.to_s.strip.downcase
    return raw if raw.empty? || raw.include?('@')
    p10 = normalize_phone_10(raw)
    p10.empty? ? raw : p10
  end

  def find_user_by_identifier(identifier)
    raw = identifier.to_s.strip
    return nil if raw.empty?

    if raw.include?('@')
      return query('SELECT * FROM users WHERE lower(email) = ? LIMIT 1;', [raw.downcase]).first
    end

    p10 = normalize_phone_10(raw)
    return nil if p10.empty?

    query('SELECT * FROM users;').find { |u| normalize_phone_10(u['phone']) == p10 }
  end

  def authenticate(identifier, password)
    return nil if identifier.to_s.strip.empty? || password.to_s.empty?
    user = find_user_by_identifier(identifier)
    return nil unless user && verify_password(password, user['password_hash'])

    if needs_rehash?(user['password_hash'])
      upgraded_hash = hash_password(password.to_s)
      exec('UPDATE users SET password_hash = ? WHERE id = ?;', [upgraded_hash, user['id']])
    end

    sanitize_user(user)
  end

  def change_password(user_id, current_pw, new_pw, keep_token = nil)
    return { error: 'La nueva contraseña debe tener al menos 6 caracteres.' } if new_pw.to_s.length < 6
    row = query('SELECT password_hash FROM users WHERE id = ? LIMIT 1;', [user_id.to_s]).first
    return { error: 'Usuario no encontrado.' } unless row
    return { error: 'La contraseña actual no es correcta.' } unless verify_password(current_pw.to_s, row['password_hash'])

    new_hash = hash_password(new_pw.to_s)
    with_transaction do
      exec('UPDATE users SET password_hash = ?, reset_requested = 0 WHERE id = ?;', [new_hash, user_id.to_s])
      if keep_token && !keep_token.to_s.empty?
        exec('DELETE FROM auth_tokens WHERE user_id = ? AND token != ?;', [user_id.to_s, keep_token.to_s])
      else
        exec('DELETE FROM auth_tokens WHERE user_id = ?;', [user_id.to_s])
      end
    end
    { ok: true }
  end

  def request_password_reset(identifier, _phone = nil)
    raw_id = identifier.to_s.strip
    p10 = normalize_phone_10(raw_id)
    if !raw_id.include?('@') && p10.empty?
      return { error: 'Ingresa tu número de WhatsApp de 10 dígitos (o correo).' }
    end
    if raw_id.include?('@') && !raw_id.downcase.match?(EMAIL_REGEX)
      return { error: 'Ingresa un correo o WhatsApp válido.' }
    end

    user = find_user_by_identifier(raw_id)
    unless user
      return { error: 'No encontramos una cuenta registrada con ese WhatsApp o correo.' }
    end
    if user['status'] == 'rejected'
      return { error: 'Esta cuenta no está activa. Contacta directamente al Coach.' }
    end

    exec('UPDATE users SET reset_requested = 1 WHERE id = ?;', [user['id']])
    { ok: true }
  end

  def admin_reset_user_password(user_id, new_pw)
    return { error: 'La clave temporal debe tener al menos 6 caracteres.' } if new_pw.to_s.length < 6
    user = query('SELECT id, phone, email FROM users WHERE id = ? LIMIT 1;', [user_id.to_s]).first
    return { error: 'Usuario no encontrado.' } unless user
    pw_hash = hash_password(new_pw.to_s)
    with_transaction do
      exec('UPDATE users SET password_hash = ?, reset_requested = 0 WHERE id = ?;', [pw_hash, user_id.to_s])
      exec('DELETE FROM auth_tokens WHERE user_id = ?;', [user_id.to_s])
    end
    { ok: true, phone: user['phone'].to_s, email: user['email'].to_s }
  end

  def delete_user_account(admin_user_id, target_user_id)
    return { error: 'No puedes eliminar tu propia cuenta activa.' } if admin_user_id.to_s == target_user_id.to_s
    with_transaction do
      user = query('SELECT id FROM users WHERE id = ? LIMIT 1;', [target_user_id.to_s]).first
      return { error: 'Cuenta no encontrada.' } unless user
      exec('DELETE FROM auth_tokens WHERE user_id = ?;', [target_user_id.to_s])
      exec('UPDATE players SET guardian_user_id = NULL WHERE guardian_user_id = ?;', [target_user_id.to_s])
      exec('DELETE FROM users WHERE id = ?;', [target_user_id.to_s])
    end
    { ok: true }
  end

  def category_for_birth_date(bdate)
    d = Date.parse(bdate.to_s)
    today = Date.today
    age = today.year - d.year - ((today.month > d.month || (today.month == d.month && today.day >= d.day)) ? 0 : 1)
    return 'U10' if age <= 10
    return 'U12' if age <= 12
    return 'U14' if age <= 14
    return 'U16' if age <= 16
    'U18'
  rescue StandardError
    nil
  end

  def register_user(params)
    name = params['name'].to_s.strip[0, 100]
    raw_email = params['email'].to_s.strip.downcase[0, 120]
    phone = params['phone'].to_s.strip[0, 30]
    phone_10 = normalize_phone_10(phone)
    email = raw_email.empty? && !phone_10.empty? ? "#{phone_10}@wa.nmg.local" : raw_email
    phone = phone_10 if phone.empty? && !phone_10.empty?
    password = params['password'].to_s
    role = %w[coach parent player].include?(params['role']) ? params['role'] : 'player'
    return { error: 'El registro público de maestros está deshabilitado.' } if role == 'coach'
    birth_date = params['birthDate'].to_s.strip[0, 20]
    auto_cat = birth_date.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? category_for_birth_date(birth_date) : nil
    raw_cat = params['category'].to_s.strip
    category = if VALID_CATEGORIES.include?(raw_cat)
                 raw_cat
               elsif auto_cat
                 auto_cat
               else
                 'Por definir'
               end
    raw_children = Array(params['children']).select { |c| c.is_a?(Hash) }.map do |c|
      cname = c['name'].to_s.strip[0, 100]
      next nil if cname.empty?
      cbirth = c['birthDate'].to_s.strip[0, 20]
      ccat_auto = cbirth.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? category_for_birth_date(cbirth) : nil
      craw_cat = c['category'].to_s.strip
      ccat = VALID_CATEGORIES.include?(craw_cat) ? craw_cat : (ccat_auto || 'Por definir')
      cpos = c['position'].to_s.strip[0, 40]
      cpos = 'Por definir' if cpos.empty?
      cj = c['jersey'].to_s.strip
      cj = (cj.empty? || cj.downcase == 'por definir') ? '--' : cj[0, 4]
      {
        'name' => cname,
        'birthDate' => cbirth,
        'category' => ccat,
        'position' => cpos,
        'jersey' => cj,
        'medicalNotes' => c['medicalNotes'].to_s.strip[0, 250]
      }
    end.compact

    if role == 'parent' && !raw_children.empty?
      child_name = raw_children.map { |c| c['name'] }.join(', ')[0, 200]
      category = raw_children.first['category']
    else
      child_name = params['childName'].to_s.strip[0, 100]
    end
    position = params['position'].to_s.strip[0, 40]
    position = 'Por definir' if position.empty?
    raw_jersey = params['jersey'].to_s.strip
    jersey = normalize_jersey_value(raw_jersey)
    level = %w[Inicial Intermedio Avanzado].include?(params['level']) ? params['level'] : 'Inicial'
    guardian_name_param = params['guardianName'].to_s.strip[0, 100]
    guardian_phone_param = params['guardianPhone'].to_s.strip[0, 30]
    medical_notes = params['medicalNotes'].to_s.strip[0, 250]
    privacy_accepted = params['privacyAccepted'] == true || params['privacyAccepted'].to_s == 'true'
    privacy_version = params['privacyVersion'].to_s.strip[0, 60]
    privacy_version = PRIVACY_NOTICE_VERSION if privacy_version.empty?

    return { error: 'Ingresa tu nombre completo.' } if name.length < 2
    if raw_email.empty?
      return { error: 'Ingresa tu número de WhatsApp a 10 dígitos.' } if phone_10.empty?
    elsif !raw_email.match?(EMAIL_REGEX)
      return { error: 'Ingresa un correo electrónico válido.' }
    end
    return { error: 'La contraseña debe tener al menos 6 caracteres.' } if password.length < 6
    return { error: 'Ingresa el nombre de tu hijo(a) para vincular su perfil.' } if role == 'parent' && child_name.empty?
    return { error: 'Debes aceptar el Aviso de Privacidad para crear tu cuenta.' } unless privacy_accepted

    meta_json = JSON.generate(
      birthDate: birth_date,
      position: position,
      jersey: jersey,
      level: level,
      guardianName: guardian_name_param,
      guardianPhone: guardian_phone_param,
      medicalNotes: medical_notes,
      children: raw_children
    )

    uid = "usr-#{SecureRandom.hex(5)}"
    now = Time.now.utc.iso8601
    pw_hash = hash_password(password)

    with_transaction do
      if !phone_10.empty?
        dup_phone = query('SELECT id, phone FROM users;').any? { |u| normalize_phone_10(u['phone']) == phone_10 }
        return { error: 'Ya existe una cuenta registrada con ese número de WhatsApp.' } if dup_phone
      end
      existing = query('SELECT id FROM users WHERE lower(email) = ? LIMIT 1;', [email])
      return { error: 'Ya existe una cuenta registrada con ese correo o WhatsApp.' } unless existing.empty?

      exec(<<~SQL, [uid, name, email, phone, pw_hash, role, category, child_name, 'pending', nil, 0, meta_json, now, privacy_version, now])
        INSERT INTO users (
          id, name, email, phone, password_hash, role, category_requested, child_name,
          status, player_id, reset_requested, registration_meta_json, privacy_accepted_at, privacy_version, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      SQL

      user = query(<<~SQL, [uid]).first
        SELECT id, name, email, phone, role, category_requested, child_name, status, player_id, reset_requested, created_at
        FROM users WHERE id = ? LIMIT 1;
      SQL
      { user: user }
    end
  end

  def update_registration_status(user_id, new_status, category = nil, plan = nil, existing_player_id = nil)
    clean_status = new_status.to_s
    return { error: 'Estado de solicitud inválido.' } unless %w[approved rejected pending].include?(clean_status)

    with_transaction do
      user = query('SELECT * FROM users WHERE id = ? LIMIT 1;', [user_id.to_s]).first
      return { error: 'Usuario no encontrado.' } unless user

      meta = safe_json_parse(user['registration_meta_json'], {})
      meta_children = Array(meta['children']).select { |c| c.is_a?(Hash) && !c['name'].to_s.strip.empty? }
      meta_birth = meta['birthDate'].to_s.strip
      meta_auto_cat = meta_birth.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? category_for_birth_date(meta_birth) : nil
      assigned_cat = if VALID_CATEGORIES.include?(category)
                       category
                     elsif VALID_CATEGORIES.include?(user['category_requested'])
                       user['category_requested']
                     elsif meta_auto_cat
                       meta_auto_cat
                     else
                       'Por definir'
                     end
      assigned_plan = ['Mensualidad Individual', 'Plan Hermanos', 'Mensualidad Pro'].include?(plan) ? plan : 'Mensualidad Individual'
      linked_player_id = user['player_id']

      if clean_status == 'approved' && %w[player parent].include?(user['role'])
        if existing_player_id && !existing_player_id.to_s.strip.empty? && existing_player_id != 'new'
          found_p = query('SELECT * FROM players WHERE id = ? LIMIT 1;', [existing_player_id.to_s]).first
          if found_p
            already_claimed = user['role'] == 'player' && !query(
              'SELECT 1 FROM users WHERE role = ? AND status = ? AND player_id = ? AND id != ? LIMIT 1;',
              ['player', 'approved', found_p['id'], user['id']]
            ).empty?
            unless already_claimed
              linked_player_id = found_p['id']
              if user['role'] == 'parent'
                g_name = found_p['guardian_name'].to_s.strip.empty? || found_p['guardian_name'] == 'Por definir' ? user['name'].to_s.strip : found_p['guardian_name']
                g_phone = found_p['guardian_phone'].to_s.strip.empty? ? user['phone'].to_s.strip : found_p['guardian_phone']
                exec(
                  'UPDATE players SET guardian_user_id = ?, guardian_name = ?, guardian_phone = ? WHERE id = ?;',
                  [user['id'], g_name, g_phone, linked_player_id]
                )
                # Si la familia inscribió hermanos adicionales en la misma solicitud, crearlos también
                if meta_children.length > 1
                  meta_children[1..-1].each do |ch|
                    ch_birth = ch['birthDate'].to_s.strip
                    ch_auto_cat = ch_birth.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? category_for_birth_date(ch_birth) : nil
                    ch_cat = VALID_CATEGORIES.include?(ch['category']) ? ch['category'] : (ch_auto_cat || 'Por definir')
                    insert_player(
                      name: ch['name'].to_s.strip,
                      category: ch_cat,
                      position: ch['position'].to_s.strip.empty? ? 'Por definir' : ch['position'].to_s.strip,
                      level: 'Inicial',
                      plan: 'Mensualidad Individual',
                      guardian_name: user['name'].strip,
                      guardian_phone: user['phone'].to_s,
                      guardian_user_id: user['id'],
                      medical_notes: ch['medicalNotes'].to_s,
                      birth_date: ch['birthDate'].to_s,
                      jersey: ch['jersey'].to_s
                    )
                  end
                end
              end
              sync_player_category_relations(linked_player_id, found_p['category'])
            end
          end
        elsif linked_player_id.nil? || linked_player_id.empty?
          if user['role'] == 'parent' && meta_children.length >= 1
            created_ids = meta_children.each_with_index.map do |ch, idx|
              c_cat = idx == 0 && ASSIGNABLE_CATEGORIES.include?(category) ? category : (ASSIGNABLE_CATEGORIES.include?(ch['category']) ? ch['category'] : assigned_cat)
              insert_player(
                name: ch['name'].to_s.strip,
                category: c_cat,
                position: ch['position'].to_s.strip.empty? ? 'Por definir' : ch['position'].to_s.strip,
                level: 'Inicial',
                plan: meta_children.length >= 2 ? 'Mensualidad Individual' : assigned_plan,
                guardian_name: user['name'].strip,
                guardian_phone: user['phone'].to_s,
                guardian_user_id: user['id'],
                medical_notes: ch['medicalNotes'].to_s,
                birth_date: ch['birthDate'].to_s,
                jersey: ch['jersey'].to_s
              )
            end.compact
            linked_player_id = created_ids.first
          else
            target_name = (user['role'] == 'parent' && !user['child_name'].to_s.strip.empty?) ? user['child_name'].strip : user['name'].strip
            guardian = if user['role'] == 'parent'
                         user['name'].strip
                       elsif !meta['guardianName'].to_s.strip.empty?
                         meta['guardianName'].to_s.strip
                       else
                         'Por definir'
                       end
            guardian_phone = if user['role'] == 'parent'
                               user['phone'].to_s
                             elsif !meta['guardianPhone'].to_s.strip.empty?
                               meta['guardianPhone'].to_s.strip
                             else
                               user['phone'].to_s
                             end
            guardian_uid = user['role'] == 'parent' ? user['id'] : nil
            linked_player_id = insert_player(
              name: target_name,
              category: assigned_cat,
              position: meta['position'].to_s.strip.empty? ? 'Por definir' : meta['position'].to_s.strip,
              level: meta['level'].to_s.strip.empty? ? 'Inicial' : meta['level'].to_s.strip,
              plan: assigned_plan,
              guardian_name: guardian,
              guardian_phone: guardian_phone,
              guardian_user_id: guardian_uid,
              medical_notes: meta['medicalNotes'].to_s,
              birth_date: meta['birthDate'].to_s,
              jersey: meta['jersey'].to_s
            )
          end
        end
      end

      exec(
        'UPDATE users SET status = ?, category_requested = ?, player_id = ? WHERE id = ?;',
        [clean_status, assigned_cat, linked_player_id, user_id.to_s]
      )
      sync_sibling_discounts!
      true
    end
  end

  def parent_add_child(user, params)
    return { error: 'Solo cuentas aprobadas de Padre/Tutor pueden agregar hijos.' } unless user && user['role'] == 'parent' && user['status'] == 'approved'
    child_name = params['name'].to_s.strip[0, 100]
    return { error: 'Ingresa el nombre completo de tu hijo(a).' } if child_name.length < 2
    bdate = params['birthDate'].to_s.strip[0, 20]
    auto_cat = bdate.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? category_for_birth_date(bdate) : nil
    cat = VALID_CATEGORIES.include?(params['category']) ? params['category'] : (auto_cat || 'Por definir')
    pos = params['position'].to_s.strip[0, 40]
    pos = 'Por definir' if pos.empty?
    med = params['medicalNotes'].to_s.strip[0, 250]
    jersey = params['jersey'].to_s.strip

    pid = insert_player(
      name: child_name,
      category: cat,
      position: pos,
      level: 'Inicial',
      plan: 'Mensualidad Individual',
      guardian_name: user['name'],
      guardian_phone: user['phone'].to_s,
      guardian_user_id: user['id'],
      medical_notes: med,
      birth_date: bdate,
      jersey: jersey
    )
    sync_sibling_discounts!
    { playerId: pid }
  end

  # ================= FULL STATE FOR CLIENT =================
  def build_state_for(user)
    settings = get_club_settings
    if user.nil? || user['status'] != 'approved'
      public_settings = settings.merge(bankName: '', clabe: '')
      return {
        user: user ? sanitize_user(user) : nil,
        settings: public_settings,
        players: [],
        teamMates: [],
        leaderboard: [],
        sessions: [],
        payments: [],
        posts: [],
        tournaments: [],
        registrations: []
      }
    end

    sync_sibling_discounts!
    exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!
    ensure_recurring_sessions!

    is_coach = approved_coach?(user)
    allowed_ids = is_coach ? nil : allowed_player_ids_for(user)

    all_players_raw = query('SELECT * FROM players ORDER BY CASE WHEN active_status = \'Baja\' THEN 1 ELSE 0 END, created_at DESC, id ASC;')
    players_raw = is_coach ? all_players_raw : all_players_raw.select { |p| allowed_ids.include?(p['id']) }
    own_categories = is_coach ? [] : players_raw.map { |p| p['category'] }.reject { |c| c.to_s.empty? || c == 'Por definir' }.uniq

    leaderboard = if is_coach
                    all_players_raw
                      .reject { |p| (p['active_status'] || 'Activo') == 'Baja' }
                      .map do |p|
                        raw_sk = safe_json_parse(p['skills_json'], {})
                        norm_sk = {}
                        SKILL_KEYS.each { |k| norm_sk[k] = clamp_int(raw_sk[k], 1, 100, 75) }
                        rating = p['rating'].to_i
                        att = p['attendance_rate'].to_i
                        streak = p['streak'].to_i
                        points = (rating * 10) + (att * 3) + (streak * 15)
                        {
                          id: p['id'],
                          name: p['name'],
                          initials: p['initials'],
                          jersey: p['jersey'],
                          category: p['category'],
                          position: p['position'],
                          level: p['level'],
                          rating: rating,
                          attendanceRate: att,
                          streak: streak,
                          points: points,
                          skills: norm_sk
                        }
                      end
                      .sort_by { |entry| [-entry[:points], -entry[:rating], -entry[:attendanceRate], entry[:name].to_s] }
                  else
                    []
                  end

    team_mates = all_players_raw
      .reject { |p| (p['active_status'] || 'Activo') == 'Baja' }
      .select { |p| is_coach || allowed_ids.include?(p['id']) || own_categories.include?(p['category']) }
      .map do |p|
        {
          id: p['id'],
          name: p['name'],
          initials: p['initials'],
          jersey: p['jersey'],
          category: p['category'],
          position: p['position'],
          level: p['level'],
          rating: p['rating'].to_i,
          attendanceRate: p['attendance_rate'].to_i,
          streak: p['streak'].to_i
        }
      end

    eval_rows = query('SELECT * FROM player_evaluations ORDER BY created_at DESC;')
    evals_by_player = Hash.new { |h, k| h[k] = [] }
    eval_rows.each do |ev|
      next if !is_coach && !allowed_ids.include?(ev['player_id'])
      evals_by_player[ev['player_id']] << {
        id: ev['id'],
        rating: ev['rating'].to_i,
        skills: safe_json_parse(ev['skills_json'], {}),
        note: ev['coach_note'].to_s,
        coachName: ev['coach_name'].to_s,
        date: format_spanish_date(ev['created_at'][0, 10])
      }
    end

    sibling_map = compute_sibling_map(all_players_raw)

    players = players_raw.map do |p|
      raw_skills = safe_json_parse(p['skills_json'], {})
      normalized_skills = {}
      SKILL_KEYS.each { |k| normalized_skills[k] = clamp_int(raw_skills[k], 1, 100, 75) }

      history = evals_by_player[p['id']]
      prev_skills = history.length >= 2 ? history[1][:skills] : nil
      deltas = {}
      if prev_skills.is_a?(Hash)
        SKILL_KEYS.each do |k|
          deltas[k] = normalized_skills[k] - clamp_int(prev_skills[k], 1, 100, normalized_skills[k])
        end
      end

      sib_info = sibling_map[p['id']] || { is_sibling: false, sibling_names: [] }
      effective_fee = sib_info[:is_sibling] ? settings[:siblingFee] : settings[:monthlyFee]

      {
        id: p['id'],
        name: p['name'],
        initials: p['initials'],
        jersey: p['jersey'],
        category: p['category'],
        position: p['position'],
        level: p['level'],
        plan: sib_info[:is_sibling] ? 'Plan Hermanos' : 'Mensualidad Individual',
        rawPlan: p['plan'],
        isSibling: sib_info[:is_sibling],
        siblingNames: is_coach || allowed_ids.nil? ? sib_info[:sibling_names] : sib_info[:sibling_names],
        effectiveMonthlyFee: effective_fee,
        activeStatus: p['active_status'] || 'Activo',
        medicalNotes: p['medical_notes'] || '',
        birthDate: p['birth_date'] || '',
        guardianName: p['guardian_name'],
        guardianPhone: p['guardian_phone'],
        guardianUserId: p['guardian_user_id'],
        attendanceRate: p['attendance_rate'].to_i,
        streak: p['streak'].to_i,
        rating: p['rating'].to_i,
        skills: normalized_skills,
        skillDeltas: deltas,
        evaluations: history.first(6),
        coachNote: p['coach_note'] || ''
      }
    end

    att_rows = query('SELECT * FROM attendance_records;')
    att_by_session = Hash.new { |h, k| h[k] = { records: {}, rsvps: {}, rsvp_notes: {} } }
    att_rows.each do |r|
      sid = r['session_id']
      pid = r['player_id']
      next if !is_coach && !allowed_ids.include?(pid)
      att_by_session[sid][:records][pid] = r['status'] if r['status'] && !r['status'].empty?
      att_by_session[sid][:rsvps][pid] = r['rsvp'] if r['rsvp'] && !r['rsvp'].empty?
      att_by_session[sid][:rsvp_notes][pid] = r['rsvp_note'] if r['rsvp_note'] && !r['rsvp_note'].empty?
    end

    sessions_raw = query('SELECT * FROM sessions ORDER BY date DESC, id DESC;')
    unless is_coach
      sessions_raw = sessions_raw.select { |s| own_categories.any? { |cat| session_matches_category?(s['category'], cat) } }
    end
    sessions = sessions_raw.map do |s|
      {
        id: s['id'],
        title: s['title'],
        category: s['category'],
        date: s['date'],
        dateLabel: format_session_date_label(s['date'], s['date_label']),
        time: s['time'],
        venue: s['venue'],
        coach: s['coach'],
        dropInFee: s['drop_in_fee'].to_i,
        status: s['status'],
        records: att_by_session[s['id']][:records],
        rsvps: att_by_session[s['id']][:rsvps],
        rsvpNotes: att_by_session[s['id']][:rsvp_notes]
      }
    end

    payments_raw = query('SELECT * FROM payments ORDER BY rowid DESC;')
    unless is_coach
      payments_raw = payments_raw.select { |p| allowed_ids.include?(p['player_id']) }
    end
    payments = payments_raw.map do |p|
      {
        id: p['id'],
        folio: p['folio'],
        playerId: p['player_id'],
        concept: p['concept'],
        category: p['category'],
        billingMonth: p['billing_month'].to_s.empty? ? p['due_date'].to_s[0, 7] : p['billing_month'].to_s,
        dueDate: p['due_date'],
        amount: p['amount'].to_i,
        paidAmount: p['paid_amount'].to_i,
        status: p['status'],
        method: p['method'],
        paidAt: p['paid_at'],
        rejectionNote: p['rejection_note'] || '',
        reminderSent: p['reminder_sent'].to_i == 1
      }
    end

    reaction_rows = query('SELECT * FROM post_reactions;')
    comment_rows = query('SELECT * FROM post_comments ORDER BY created_at ASC;')

    posts = query('SELECT * FROM posts ORDER BY pinned DESC, created_at DESC;').map do |post|
      pid = post['id']
      p_reacts = reaction_rows.select { |r| r['post_id'] == pid }
      reactions = {
        fire: build_reaction_obj('🔥', 'fire', p_reacts, user['id']),
        ball: build_reaction_obj('🏀', 'ball', p_reacts, user['id']),
        clap: build_reaction_obj('👏', 'clap', p_reacts, user['id']),
        heart: build_reaction_obj('💜', 'heart', p_reacts, user['id'])
      }
      comments = comment_rows.select { |c| c['post_id'] == pid }.map do |c|
        {
          id: c['id'],
          authorId: c['user_id'],
          author: c['author_name'],
          initials: c['author_initials'],
          role: c['author_role'],
          text: c['body'],
          time: format_relative(c['created_at'])
        }
      end
      poll = safe_json_parse(post['poll_json'], nil)
      if poll.is_a?(Hash)
        voted_opt = poll['votesByUser'].is_a?(Hash) ? poll['votesByUser'][user['id']] : nil
        poll = {
          question: poll['question'].to_s,
          userVote: voted_opt,
          options: Array(poll['options']).map { |o| { id: o['id'].to_s, label: o['label'].to_s, votes: o['votes'].to_i } }
        }
      else
        poll = nil
      end

      {
        id: pid,
        authorId: post['author_id'],
        authorName: post['author_name'],
        authorInitials: post['author_initials'],
        authorRole: post['author_role'],
        tag: post['tag'],
        pinned: post['pinned'].to_i == 1,
        createdAt: format_relative(post['created_at']),
        body: post['body'],
        imageUrl: post['image_url'],
        poll: poll,
        reactions: reactions,
        comments: comments
      }
    end

    callup_rows = query('SELECT * FROM tournament_callups;')
    match_rows = query('SELECT * FROM tournament_matches ORDER BY date ASC;')
    tournaments = query('SELECT * FROM tournaments ORDER BY id DESC;').map do |t|
      callups = {}
      callup_rows.select { |c| c['tournament_id'] == t['id'] }.each do |c|
        next if !is_coach && !allowed_ids.include?(c['player_id'])
        callups[c['player_id']] = c['status']
      end
      matches = match_rows.select { |m| m['tournament_id'] == t['id'] }.map do |m|
        {
          id: m['id'],
          category: m['category'],
          rival: m['rival'],
          date: m['date'],
          dateIso: m['date_iso'].to_s,
          time: m['time'],
          court: m['court'],
          description: m['description'].to_s,
          nmgScore: m['nmg_score'].nil? ? nil : m['nmg_score'].to_i,
          rivalScore: m['rival_score'].nil? ? nil : m['rival_score'].to_i,
          status: m['status']
        }
      end
      {
        id: t['id'],
        name: t['name'],
        organizer: t['organizer'],
        dates: t['dates'],
        startDate: t['start_date'].to_s,
        endDate: t['end_date'].to_s,
        description: t['description'].to_s,
        venue: t['venue'],
        status: t['status'],
        categories: safe_json_parse(t['categories_json'], []),
        feePerPlayer: t['fee_per_player'].to_i,
        callups: callups,
        matches: matches
      }
    end

    registrations = []
    if is_coach
      registrations = query(<<~SQL).map do |u|
        SELECT id, name, email, phone, role, category_requested, child_name, status, player_id, reset_requested, registration_meta_json, created_at
        FROM users
        ORDER BY CASE WHEN reset_requested = 1 THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END, created_at DESC;
      SQL
        rmeta = safe_json_parse(u['registration_meta_json'], {})
        {
          id: u['id'],
          name: u['name'],
          email: u['email'],
          phone: u['phone'],
          role: u['role'],
          categoryRequested: u['category_requested'],
          childName: u['child_name'],
          children: Array(rmeta['children']),
          status: u['status'],
          playerId: u['player_id'],
          resetRequested: u['reset_requested'].to_i == 1,
          createdAt: u['created_at']
        }
      end
    end

    result = {
      user: sanitize_user(user),
      settings: settings,
      players: players,
      teamMates: team_mates,
      leaderboard: leaderboard,
      sessions: sessions,
      payments: payments,
      posts: posts,
      tournaments: tournaments,
      registrations: registrations
    }
    result[:storageHealth] = storage_health_summary if is_coach
    result
  end

  # ================= MUTATIONS =================
  def create_post(user, params)
    body = params['body'].to_s.strip[0, 3000]
    return { error: 'Escribe un mensaje antes de publicar.' } if body.empty?

    sync_sibling_discounts!
    exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!
    ensure_recurring_sessions!

    is_coach = approved_coach?(user)
    allowed_tags = ['Aviso Oficial', 'Entrenamiento', 'Partido', 'Comunidad']
    tag = (is_coach && allowed_tags.include?(params['tag'])) ? params['tag'] : 'Comunidad'
    pinned = (is_coach && params['pinned'] == true) ? 1 : 0

    image_url = save_uploaded_image(params['imageDataUrl'])

    poll_json = nil
    if is_coach
      q = params['pollQuestion'].to_s.strip[0, 220]
      opts = Array(params['pollOptions']).map { |o| o.to_s.strip[0, 120] }.reject(&:empty?)
      if !q.empty? && opts.length >= 2
        poll_obj = {
          question: q,
          votesByUser: {},
          options: opts.first(4).each_with_index.map { |lbl, i| { id: "opt-#{Time.now.to_i}-#{i}", label: lbl, votes: 0 } }
        }
        poll_json = JSON.generate(poll_obj)
      end
    end

    pid = "POST-#{SecureRandom.hex(4)}"
    now = Time.now.utc.iso8601
    role_label = role_display(user['role'])
    exec(<<~SQL)
      INSERT INTO posts (id, author_id, author_name, author_initials, author_role, tag, pinned, body, image_url, poll_json, created_at)
      VALUES (
        #{sql_str(pid)},
        #{sql_str(user['id'])},
        #{sql_str(user['name'])},
        #{sql_str(initials_for(user['name']))},
        #{sql_str(role_label)},
        #{sql_str(tag)},
        #{pinned},
        #{sql_str(body)},
        #{sql_str(image_url)},
        #{sql_str(poll_json)},
        #{sql_str(now)}
      );
    SQL
    target_uids = query("SELECT id FROM users WHERE status = 'approved' AND id != ?;", [user['id'].to_s]).map { |u| u['id'] }
    dispatch_push_async(target_uids, {
      title: "NMG Academy · #{tag}",
      body: "#{user['name']}: #{body[0, 110]}",
      url: '/',
      tag: "post-#{pid}"
    })
    { id: pid }
  end

  def ensure_vapid_keys!
    pub = query("SELECT value FROM club_settings WHERE key = 'vapid_public_key' LIMIT 1;").first
    priv = query("SELECT value FROM club_settings WHERE key = 'vapid_private_pem' LIMIT 1;").first
    if pub && priv && !pub['value'].to_s.empty? && !priv['value'].to_s.empty?
      return { public_key: pub['value'], private_pem: priv['value'] }
    end

    keys = NmgWebPush.generate_vapid_keys
    exec("INSERT OR REPLACE INTO club_settings (key, value) VALUES ('vapid_public_key', ?);", [keys[:public_key]])
    exec("INSERT OR REPLACE INTO club_settings (key, value) VALUES ('vapid_private_pem', ?);", [keys[:private_pem]])
    keys
  end

  def vapid_public_key
    ensure_vapid_keys![:public_key]
  end

  def save_push_subscription(user_id, sub_params, user_agent = '')
    endpoint = sub_params['endpoint'].to_s.strip
    keys = sub_params['keys'].is_a?(Hash) ? sub_params['keys'] : {}
    p256dh = keys['p256dh'].to_s.strip
    auth = keys['auth'].to_s.strip
    return false if endpoint.empty? || p256dh.empty? || auth.empty?

    sid = "PSUB-#{SecureRandom.hex(6)}"
    now = Time.now.utc.iso8601
    exec(<<~SQL, [sid, user_id.to_s, endpoint, p256dh, auth, user_agent.to_s[0, 200], now])
      INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = excluded.user_agent;
    SQL
    true
  end

  def delete_push_subscription(user_id, endpoint)
    exec('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?;', [user_id.to_s, endpoint.to_s])
    true
  end

  def user_ids_for_categories(categories)
    cats = Array(categories).map(&:to_s).reject(&:empty?)
    return [] if cats.empty?

    ph = cats.map { '?' }.join(',')
    players = query("SELECT id, guardian_user_id FROM players WHERE category IN (#{ph}) AND COALESCE(active_status, 'Activo') = 'Activo';", cats)
    pids = players.map { |p| p['id'] }
    uids = players.map { |p| p['guardian_user_id'] }.compact
    unless pids.empty?
      p_ph = pids.map { '?' }.join(',')
      linked = query("SELECT id FROM users WHERE status = 'approved' AND player_id IN (#{p_ph});", pids)
      uids.concat(linked.map { |u| u['id'] })
    end
    uids.uniq
  end

  def dispatch_push_sync(user_ids, payload)
    uids = Array(user_ids).map(&:to_s).uniq.reject(&:empty?)
    return { sent: 0, failed: 0, gone: 0 } if uids.empty?

    keys = ensure_vapid_keys!
    ph = uids.map { '?' }.join(',')
    subs = query("SELECT * FROM push_subscriptions WHERE user_id IN (#{ph});", uids)
    return { sent: 0, failed: 0, gone: 0 } if subs.empty?

    sent = 0
    failed = 0
    gone = 0
    subs.each do |sub|
      res = NmgWebPush.send_notification(sub, payload, keys[:public_key], keys[:private_pem])
      if res == :ok
        sent += 1
      elsif res == :gone
        gone += 1
        exec('DELETE FROM push_subscriptions WHERE id = ?;', [sub['id']])
      else
        failed += 1
      end
    end
    { sent: sent, failed: failed, gone: gone }
  end

  def dispatch_push_async(user_ids, payload)
    return if ENV['NMG_DISABLE_PUSH'] == '1'
    Thread.new do
      dispatch_push_sync(user_ids, payload)
    rescue StandardError
      nil
    end
  end

  def send_test_push(user_id)
    dispatch_push_sync([user_id], {
      title: 'NMG Academy',
      body: 'Las notificaciones en tu celular ya están activas.',
      url: '/',
      tag: 'nmg-test'
    })
  end

  def record_push_history(title, body, kind: 'manual', sent_by: 'Sistema NMG', recipients_count: 0)
    nid = "pn-#{SecureRandom.hex(4)}"
    exec(
      'INSERT INTO push_notifications_history (id, title, body, kind, sent_by, recipients_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?);',
      [nid, title.to_s.strip[0, 120], body.to_s.strip[0, 400], kind.to_s, sent_by.to_s[0, 80], recipients_count.to_i, Time.now.utc.iso8601]
    )
    nid
  end

  def list_push_history(limit = 25)
    lim = [[limit.to_i, 1].max, 50].min
    query("SELECT id, title, body, kind, sent_by, recipients_count, created_at FROM push_notifications_history ORDER BY created_at DESC LIMIT #{lim};").map do |r|
      {
        id: r['id'],
        title: r['title'],
        body: r['body'],
        kind: r['kind'] || 'manual',
        sentBy: r['sent_by'] || 'NMG Academy',
        recipientsCount: r['recipients_count'].to_i,
        createdAt: r['created_at'],
        timeLabel: format_relative(r['created_at'])
      }
    end
  end

  def broadcast_push_notification(coach_user, title, body)
    clean_title = title.to_s.strip[0, 100]
    clean_body = body.to_s.strip[0, 320]
    return { error: 'Escribe un título y un mensaje para la notificación.' } if clean_title.empty? || clean_body.empty?

    uids = query("SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id IN (SELECT id FROM users WHERE status = 'approved');").map { |r| r['user_id'] }
    nid = record_push_history(
      clean_title,
      clean_body,
      kind: 'broadcast',
      sent_by: coach_user ? coach_user['name'].to_s : 'Coach NMG',
      recipients_count: uids.length
    )

    unless uids.empty?
      dispatch_push_async(uids, {
        title: clean_title,
        body: clean_body,
        url: '/',
        tag: "nmg-broadcast-#{nid}"
      })
    end

    {
      ok: true,
      id: nid,
      queued: !uids.empty?,
      subscribedUsers: uids.length,
      history: list_push_history
    }
  end

  def reminder_already_sent?(key)
    !query('SELECT 1 FROM push_reminders_sent WHERE reminder_key = ? LIMIT 1;', [key.to_s]).empty?
  end

  def mark_reminder_sent!(key)
    exec('INSERT OR IGNORE INTO push_reminders_sent (reminder_key, sent_at) VALUES (?, ?);', [key.to_s, Time.now.utc.iso8601])
  end

  def process_scheduled_push_reminders!(now_time = Time.now)
    return 0 if ENV['NMG_DISABLE_PUSH'] == '1'

    sent_batches = 0
    today_date = now_time.to_date
    today_str = today_date.strftime('%Y-%m-%d')
    tomorrow_str = (today_date + 1).strftime('%Y-%m-%d')

    # 1. Recordatorio ~5 horas antes de cada entrenamiento
    upcoming_sessions = query(
      "SELECT * FROM sessions WHERE date IN (?, ?) AND COALESCE(status, '') NOT IN ('Completada', 'Cancelada');",
      [today_str, tomorrow_str]
    )
    upcoming_sessions.each do |s|
      rkey = "session-5h:#{s['id']}"
      next if reminder_already_sent?(rkey)

      m = s['time'].to_s.match(/(\d{1,2}):(\d{2})/)
      next unless m && s['date'].to_s =~ /\A(\d{4})-(\d{2})-(\d{2})\z/

      start_t = Time.new(Regexp.last_match(1).to_i, Regexp.last_match(2).to_i, Regexp.last_match(3).to_i, m[1].to_i, m[2].to_i, 0)
      diff_sec = start_t - now_time
      next unless diff_sec > 0 && diff_sec <= (5 * 3600 + 900)

      raw_cat = s['category'].to_s.strip
      cats = raw_cat == 'Todas' ? VALID_CATEGORIES : raw_cat.split(',').map(&:strip).select { |c| VALID_CATEGORIES.include?(c) }
      uids = user_ids_for_categories(cats)
      next if uids.empty?
      mark_reminder_sent!(rkey)

      record_push_history('Entrenamiento hoy · NMG Academy', "#{s['title']} a las #{s['time']} en #{s['venue']}.", kind: 'auto', sent_by: 'Recordatorio automático', recipients_count: uids.length)
      dispatch_push_async(uids, {
        title: 'Entrenamiento hoy · NMG Academy',
        body: "#{s['title']} a las #{s['time']} en #{s['venue']}.",
        url: '/',
        tag: rkey
      })
      sent_batches += 1
    end

    # 2. Recordatorio cuando falten <= 5 días para la fecha de pago
    active_players = query("SELECT id, name, guardian_user_id FROM players WHERE COALESCE(active_status, 'Activo') = 'Activo';")
    active_players.each do |pl|
      latest = query(
        "SELECT status, due_date, amount FROM payments WHERE player_id = ? AND status != 'Condonado' AND concept NOT LIKE 'Sesión %' ORDER BY rowid DESC LIMIT 1;",
        [pl['id']]
      ).first
      next unless latest && latest['due_date'].to_s =~ /\A\d{4}-\d{2}-\d{2}\z/

      due_d = Date.parse(latest['due_date'])
      days_left = (due_d - today_date).to_i
      next unless days_left >= 0 && days_left <= 5

      rkey = "pay-5d:#{pl['id']}:#{latest['due_date']}"
      next if reminder_already_sent?(rkey)

      uids = []
      uids << pl['guardian_user_id'] if pl['guardian_user_id'] && !pl['guardian_user_id'].to_s.empty?
      linked = query("SELECT id FROM users WHERE status = 'approved' AND player_id = ?;", [pl['id']])
      uids.concat(linked.map { |u| u['id'] })
      uids.uniq!
      next if uids.empty?
      mark_reminder_sent!(rkey)

      when_txt = days_left == 0 ? 'hoy' : (days_left == 1 ? 'mañana' : "en #{days_left} días")
      pay_msg = "La mensualidad de #{pl['name']} vence #{when_txt} (#{latest['due_date']})."
      record_push_history('Recordatorio de mensualidad · NMG', pay_msg, kind: 'auto', sent_by: 'Recordatorio automático', recipients_count: uids.length)
      dispatch_push_async(uids, {
        title: 'Recordatorio de mensualidad · NMG',
        body: pay_msg,
        url: '/',
        tag: rkey
      })
      sent_batches += 1
    end

    sent_batches
  end

  def toggle_reaction(user, post_id, key)
    return unless %w[fire ball clap heart].include?(key)
    with_transaction do
      post = query('SELECT id FROM posts WHERE id = ? LIMIT 1;', [post_id.to_s]).first
      return unless post
      exists = query(
        'SELECT 1 FROM post_reactions WHERE post_id = ? AND user_id = ? AND reaction_key = ? LIMIT 1;',
        [post_id.to_s, user['id'].to_s, key.to_s]
      )
      if exists.empty?
        exec('INSERT INTO post_reactions (post_id, user_id, reaction_key) VALUES (?, ?, ?);', [post_id.to_s, user['id'].to_s, key.to_s])
      else
        exec('DELETE FROM post_reactions WHERE post_id = ? AND user_id = ? AND reaction_key = ?;', [post_id.to_s, user['id'].to_s, key.to_s])
      end
    end
  end

  def add_comment(user, post_id, body)
    clean = body.to_s.strip[0, 800]
    return if clean.empty?
    post = query("SELECT id FROM posts WHERE id = #{sql_str(post_id)} LIMIT 1;").first
    return unless post
    cid = "cmt-#{SecureRandom.hex(4)}"
    now = Time.now.utc.iso8601
    exec(<<~SQL)
      INSERT INTO post_comments (id, post_id, user_id, author_name, author_initials, author_role, body, created_at)
      VALUES (
        #{sql_str(cid)},
        #{sql_str(post_id)},
        #{sql_str(user['id'])},
        #{sql_str(user['name'])},
        #{sql_str(initials_for(user['name']))},
        #{sql_str(role_display(user['role']))},
        #{sql_str(clean)},
        #{sql_str(now)}
      );
    SQL
  end

  def vote_poll(user, post_id, option_id)
    with_transaction do
      row = query('SELECT poll_json FROM posts WHERE id = ? LIMIT 1;', [post_id.to_s]).first
      return unless row && row['poll_json']
      poll = safe_json_parse(row['poll_json'], nil)
      return unless poll.is_a?(Hash)
      poll['votesByUser'] ||= {}
      prev = poll['votesByUser'][user['id']]
      return if prev == option_id
      if prev
        prev_opt = Array(poll['options']).find { |o| o['id'] == prev }
        prev_opt['votes'] = [0, prev_opt['votes'].to_i - 1].max if prev_opt
      end
      next_opt = Array(poll['options']).find { |o| o['id'] == option_id }
      return unless next_opt
      next_opt['votes'] = next_opt['votes'].to_i + 1
      poll['votesByUser'][user['id']] = option_id
      exec('UPDATE posts SET poll_json = ? WHERE id = ?;', [JSON.generate(poll), post_id.to_s])
    end
  end

  def toggle_pin_post(post_id)
    row = query("SELECT pinned FROM posts WHERE id = #{sql_str(post_id)} LIMIT 1;").first
    return unless row
    next_val = row['pinned'].to_i == 1 ? 0 : 1
    exec("UPDATE posts SET pinned = #{next_val} WHERE id = #{sql_str(post_id)};")
  end

  def delete_post(user, post_id)
    row = query("SELECT author_id, image_url FROM posts WHERE id = #{sql_str(post_id)} LIMIT 1;").first
    return false unless row
    return false unless approved_coach?(user) || row['author_id'] == user['id']

    if row['image_url'] && row['image_url'].start_with?('/uploads/')
      img_file = File.join(UPLOADS_DIR, File.basename(row['image_url']))
      File.delete(img_file) if File.exist?(img_file)
    end
    exec("DELETE FROM post_comments WHERE post_id = #{sql_str(post_id)};")
    exec("DELETE FROM post_reactions WHERE post_id = #{sql_str(post_id)};")
    exec("DELETE FROM posts WHERE id = #{sql_str(post_id)};")
    true
  end

  def delete_comment(user, post_id, comment_id)
    row = query("SELECT user_id FROM post_comments WHERE id = #{sql_str(comment_id)} AND post_id = #{sql_str(post_id)} LIMIT 1;").first
    return false unless row
    return false unless approved_coach?(user) || row['user_id'] == user['id']
    exec("DELETE FROM post_comments WHERE id = #{sql_str(comment_id)} AND post_id = #{sql_str(post_id)};")
    true
  end

  def session_matches_category?(session_cat, player_cat)
    sc = session_cat.to_s.strip
    return true if sc == 'Todas'
    sc.split(',').map(&:strip).include?(player_cat.to_s.strip)
  end

  def ensure_recurring_sessions!(today_date = Date.today, weeks_ahead = 8)
    return if ENV['NMG_DISABLE_AUTO_SESSIONS'] == '1'

    settings = get_club_settings
    default_venue = settings[:venues].first || 'Cancha Deportivo Sedena Huizachal'
    today_str = today_date.strftime('%Y-%m-%d')
    end_date = today_date + (weeks_ahead * 7)

    slots = [
      {
        time: '19:00 – 20:30',
        title: 'Entrenamiento Mini Femenil y Varonil (<13 años)',
        category: 'U10, U12'
      },
      {
        time: '20:30 – 22:00',
        title: 'Entrenamiento Varonil Exclusivo (14 a +18 años)',
        category: 'U14, U16, U18'
      }
    ]

    existing_rows = query('SELECT date, time FROM sessions WHERE date >= ? AND date <= ?;', [today_str, end_date.strftime('%Y-%m-%d')])
    existing_keys = {}
    existing_rows.each { |r| existing_keys["#{r['date']}|#{r['time']}"] = true }

    to_insert = []
    d = today_date
    while d <= end_date
      if [2, 4].include?(d.wday) # Martes (2) y Jueves (4)
        d_str = d.strftime('%Y-%m-%d')
        slots.each do |slot|
          key = "#{d_str}|#{slot[:time]}"
          next if existing_keys[key]
          to_insert << [
            "S-#{SecureRandom.hex(3).upcase}",
            slot[:title],
            slot[:category],
            d_str,
            format_spanish_date(d_str),
            slot[:time],
            default_venue,
            'Sebastián Alcántara / César Reyes',
            0,
            d_str == today_str ? 'Pendiente de lista' : 'Programada'
          ]
        end
      end
      d += 1
    end

    return if to_insert.empty?

    with_transaction do
      to_insert.each do |row|
        exec(<<~SQL, row)
          INSERT INTO sessions (id, title, category, date, date_label, time, venue, coach, drop_in_fee, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        SQL
      end
    end
  end

  def create_session(user, params)
    sid = "S-#{SecureRandom.hex(3).upcase}"
    title = params['title'].to_s.strip[0, 120]
    title = 'Entrenamiento Técnico' if title.empty?
    raw_cat = params['category'].to_s.strip
    cat = if raw_cat == 'Todas'
            'Todas'
          else
            parts = raw_cat.split(',').map(&:strip).select { |c| VALID_CATEGORIES.include?(c) }.uniq
            parts.empty? ? 'U14' : parts.join(', ')
          end
    date = params['date'].to_s.strip
    date = Date.today.strftime('%Y-%m-%d') unless date.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    date_label = format_spanish_date(date)
    time = params['time'].to_s.strip[0, 40]
    time = '17:30 – 19:00' if time.empty?
    venue = params['venue'].to_s.strip[0, 80]
    venue = 'Cancha Deportivo Sedena Huizachal' if venue.empty?
    fee = clamp_int(params['dropInFee'], 0, 50_000, 180)
    coach_name = user['name'].to_s.strip.empty? ? 'Coach NMG' : user['name'].to_s.strip

    exec(<<~SQL)
      INSERT INTO sessions (id, title, category, date, date_label, time, venue, coach, drop_in_fee, status)
      VALUES (
        #{sql_str(sid)},
        #{sql_str(title)},
        #{sql_str(cat)},
        #{sql_str(date)},
        #{sql_str(date_label)},
        #{sql_str(time)},
        #{sql_str(venue)},
        #{sql_str(coach_name)},
        #{fee},
        'Pendiente de lista'
      );
    SQL
    sid
  end

  def recalculate_player_attendance!(player_id)
    player = query('SELECT id, category FROM players WHERE id = ? LIMIT 1;', [player_id.to_s]).first
    return unless player

    rows = query(<<~SQL, [player['id']])
      SELECT s.id, s.date, s.category, r.status
      FROM sessions s
      JOIN attendance_records r ON r.session_id = s.id AND r.player_id = ?
      WHERE s.status = 'Completada'
      ORDER BY s.date ASC, s.id ASC;
    SQL
    rows = rows.select { |r| session_matches_category?(r['category'], player['category']) }

    denom = 0
    numer = 0
    streak = 0
    rows.each do |r|
      st = r['status'].to_s
      next if st.empty? || st == 'excused'
      if %w[present late].include?(st)
        denom += 1
        numer += 1
        streak += 1
      elsif st == 'absent'
        denom += 1
        streak = 0
      end
    end

    rate = denom > 0 ? ((numer * 100.0) / denom).round : 100
    exec('UPDATE players SET attendance_rate = ?, streak = ? WHERE id = ?;', [rate, streak, player['id']])
  end

  def recalculate_category_attendance!(category = nil)
    players = if category.nil? || category == 'Todas'
                query('SELECT id FROM players;')
              else
                cats = category.to_s.split(',').map(&:strip).reject(&:empty?)
                if cats.empty?
                  []
                else
                  placeholders = cats.map { '?' }.join(',')
                  query("SELECT id FROM players WHERE category IN (#{placeholders});", cats)
                end
              end
    players.each { |p| recalculate_player_attendance!(p['id']) }
  end

  def update_session_status(session_id, new_status)
    clean = new_status.to_s
    return { error: 'Estado de sesión inválido.' } unless ['Pendiente de lista', 'Completada', 'Cancelada'].include?(clean)

    with_transaction do
      sess = query('SELECT category FROM sessions WHERE id = ? LIMIT 1;', [session_id.to_s]).first
      return { error: 'Sesión no encontrada.' } unless sess
      exec('UPDATE sessions SET status = ? WHERE id = ?;', [clean, session_id.to_s])
      recalculate_category_attendance!(sess['category'])
    end
    { ok: true }
  end

  def delete_session(session_id)
    with_transaction do
      sess = query('SELECT category FROM sessions WHERE id = ? LIMIT 1;', [session_id.to_s]).first
      exec('DELETE FROM attendance_records WHERE session_id = ?;', [session_id.to_s])
      exec('DELETE FROM sessions WHERE id = ?;', [session_id.to_s])
      recalculate_category_attendance!(sess['category']) if sess
    end
  end

  def save_roll_call(session_id, records, auto_bill)
    return 0 unless records.is_a?(Hash)

    with_transaction do
      session = query('SELECT * FROM sessions WHERE id = ? LIMIT 1;', [session_id.to_s]).first
      return 0 if session.nil? || session['status'] == 'Cancelada'

      exec('UPDATE sessions SET status = ? WHERE id = ?;', ['Completada', session_id.to_s])
      generated = 0
      now = Time.now.utc.iso8601

      records.each do |pid, status|
        pid_s = pid.to_s
        clean_st = %w[present late absent excused].include?(status) ? status : ''
        existing = query('SELECT status, rsvp FROM attendance_records WHERE session_id = ? AND player_id = ? LIMIT 1;', [session_id.to_s, pid_s]).first
        rsvp = existing ? existing['rsvp'].to_s : ''

        exec(<<~SQL, [session_id.to_s, pid_s, clean_st, rsvp, clean_st])
          INSERT INTO attendance_records (session_id, player_id, status, rsvp)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(session_id, player_id) DO UPDATE SET status = ?;
        SQL

        player = query('SELECT * FROM players WHERE id = ? LIMIT 1;', [pid_s]).first
        next unless player

        recalculate_player_attendance!(pid_s)

        if %w[present late].include?(clean_st) && auto_bill && player['plan'] == 'Por sesión' && session['drop_in_fee'].to_i > 0
          concept = "Sesión #{session_id}: #{session['title']}"
          dup = query('SELECT 1 FROM payments WHERE player_id = ? AND concept = ? LIMIT 1;', [pid_s, concept])
          if dup.empty?
            pay_id = "PAY-#{SecureRandom.hex(4)}"
            folio = generate_unique_folio
            exec(<<~SQL, [pay_id, folio, pid_s, concept, player['category'], session['date'], session['drop_in_fee'].to_i, now])
              INSERT INTO payments (id, folio, player_id, concept, category, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
            SQL
            generated += 1
          end
        end
      end
      recalculate_category_attendance!(session['category'])
      generated
    end
  end

  def set_rsvp(user, session_id, player_id, rsvp, note = nil)
    return false unless can_manage_player?(user, player_id)
    clean = %w[going not_going excuse_request].include?(rsvp) ? rsvp : ''
    clean_note = clean == 'going' ? '' : note.to_s.strip[0, 240]
    final_note = clean_note
    with_transaction do
      existing = query('SELECT status, rsvp_note FROM attendance_records WHERE session_id = ? AND player_id = ? LIMIT 1;', [session_id.to_s, player_id.to_s]).first
      st = existing ? existing['status'].to_s : ''
      final_note = clean == 'going' ? '' : (clean_note.empty? ? (existing ? existing['rsvp_note'].to_s : '') : clean_note)
      exec(<<~SQL, [session_id.to_s, player_id.to_s, st, clean, final_note, clean, final_note])
        INSERT INTO attendance_records (session_id, player_id, status, rsvp, rsvp_note)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(session_id, player_id) DO UPDATE SET rsvp = ?, rsvp_note = ?;
      SQL
    end
    if %w[not_going excuse_request].include?(clean)
      coaches = query("SELECT id FROM users WHERE role = 'coach' AND status = 'approved';").map { |u| u['id'] }
      pl = query('SELECT name FROM players WHERE id = ? LIMIT 1;', [player_id.to_s]).first
      pname = pl ? pl['name'] : 'Un alumno'
      msg = final_note.empty? ? "#{pname} avisó que no podrá asistir." : "#{pname}: #{final_note}"
      dispatch_push_async(coaches, {
        title: clean == 'excuse_request' ? 'Justificante de falta' : 'Aviso de inasistencia',
        body: msg,
        url: '/',
        tag: "rsvp-#{session_id}-#{player_id}"
      })
    end
    true
  end

  def create_charge(params)
    player = query("SELECT * FROM players WHERE id = #{sql_str(params['playerId'])} LIMIT 1;").first
    return { error: 'Jugador no encontrado.' } unless player
    amt = clamp_int(params['amount'], 0, 500_000, 0)
    return { error: 'El monto debe ser mayor a $0.' } if amt <= 0

    now = Time.now.utc.iso8601
    pay_id = "PAY-#{SecureRandom.hex(4)}"
    folio = generate_unique_folio
    concept = params['concept'].to_s.strip[0, 120]
    concept = 'Cargo de entrenamiento' if concept.empty?
    due = params['dueDate'].to_s.strip
    due = Date.today.strftime('%Y-%m-%d') unless due.match?(/\A\d{4}-\d{2}-\d{2}\z/)

    exec(<<~SQL, [pay_id, folio, player['id'], concept, player['category'], due, amt, now])
      INSERT INTO payments (id, folio, player_id, concept, category, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
    SQL
    { ok: true }
  end

  def create_bulk_charges(params)
    amt = clamp_int(params['amount'], 0, 500_000, 0)
    return 0 if amt <= 0
    cat = params['category'].to_s
    concept = params['concept'].to_s.strip[0, 120]
    concept = 'Mensualidad' if concept.empty?
    due = params['dueDate'].to_s.strip
    due = Date.today.strftime('%Y-%m-%d') unless due.match?(/\A\d{4}-\d{2}-\d{2}\z/)

    with_transaction do
      targets = if cat == 'Todas'
                  query("SELECT * FROM players WHERE COALESCE(active_status, 'Activo') = 'Activo';")
                else
                  query("SELECT * FROM players WHERE category = ? AND COALESCE(active_status, 'Activo') = 'Activo';", [cat])
                end
      now = Time.now.utc.iso8601
      inserted = 0

      targets.each_with_index do |p, idx|
        dup = query('SELECT 1 FROM payments WHERE player_id = ? AND concept = ? LIMIT 1;', [p['id'], concept])
        next unless dup.empty?
        pay_id = "PAY-#{SecureRandom.hex(4)}-#{idx}"
        folio = generate_unique_folio
        exec(<<~SQL, [pay_id, folio, p['id'], concept, p['category'], due, amt, now])
          INSERT INTO payments (id, folio, player_id, concept, category, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
        SQL
        inserted += 1
      end
      inserted
    end
  end

  def record_payment(payment_id, add_amount, method)
    pay = query("SELECT * FROM payments WHERE id = #{sql_str(payment_id)} LIMIT 1;").first
    return false unless pay
    add = clamp_int(add_amount, 0, 500_000, 0)
    return false if add <= 0
    new_paid = [pay['amount'].to_i, pay['paid_amount'].to_i + add].min
    new_status = new_paid >= pay['amount'].to_i ? 'Pagado' : 'Parcial'
    clean_method = (method && !method.to_s.strip.empty?) ? method.to_s.strip[0, 60] : 'Transferencia SPEI'
    paid_at = Time.now.strftime('%Y-%m-%d')
    next_due_clause = if new_status == 'Pagado' && !pay['concept'].to_s.start_with?('Sesión ')
                        ", due_date = #{sql_str(next_cycle_due_iso(paid_at))}"
                      else
                        ''
                      end
    exec(<<~SQL)
      UPDATE payments
      SET paid_amount = #{new_paid},
          status = #{sql_str(new_status)},
          method = #{sql_str(clean_method)},
          rejection_note = '',
          paid_at = #{sql_str(paid_at)}#{next_due_clause}
      WHERE id = #{sql_str(payment_id)};
    SQL
    exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!(pay['player_id']) if new_status == 'Pagado'
    true
  end

  def waive_payment(payment_id)
    exec("UPDATE payments SET status = 'Condonado' WHERE id = #{sql_str(payment_id)};")
  end

  def remind_payment(payment_id)
    exec("UPDATE payments SET reminder_sent = 1 WHERE id = #{sql_str(payment_id)};")
  end

  def delete_payment(payment_id)
    exec("DELETE FROM payments WHERE id = #{sql_str(payment_id)};")
  end

  PAYMENT_CYCLE_DAYS = 30

  def next_cycle_due_iso(iso_date)
    d = Date.parse(iso_date.to_s)
    (d + PAYMENT_CYCLE_DAYS).strftime('%Y-%m-%d')
  rescue StandardError
    (Date.today + PAYMENT_CYCLE_DAYS).strftime('%Y-%m-%d')
  end

  def next_month_iso(iso_date)
    next_cycle_due_iso(iso_date)
  end

  def find_latest_tuition_row(player_id)
    query(<<~SQL, [player_id.to_s]).first
      SELECT * FROM payments
      WHERE player_id = ?
        AND status != 'Condonado'
        AND concept NOT LIKE 'Sesión %'
      ORDER BY rowid DESC
      LIMIT 1;
    SQL
  end

  def find_latest_paid_tuition_row(player_id, exclude_id = nil)
    if exclude_id
      query(<<~SQL, [player_id.to_s, exclude_id.to_s]).first
        SELECT * FROM payments
        WHERE player_id = ?
          AND id != ?
          AND status = 'Pagado'
          AND concept NOT LIKE 'Sesión %'
        ORDER BY rowid DESC
        LIMIT 1;
      SQL
    else
      query(<<~SQL, [player_id.to_s]).first
        SELECT * FROM payments
        WHERE player_id = ?
          AND status = 'Pagado'
          AND concept NOT LIKE 'Sesión %'
        ORDER BY rowid DESC
        LIMIT 1;
      SQL
    end
  end

  def normalize_phone_10(raw_phone)
    digits = raw_phone.to_s.gsub(/\D/, '')
    digits.length >= 10 ? digits[-10, 10] : ''
  end

  # Determina qué alumnos activos califican como hermanos:
  # 1) 2+ alumnos activos bajo la misma cuenta familiar (guardian_user_id),
  # 2) 2+ alumnos activos con el mismo WhatsApp de tutor (10 dígitos), o
  # 3) Plan fijado explícitamente en 'Plan Hermanos' por el Coach.
  def compute_sibling_map(players_list = nil)
    all = players_list || query('SELECT id, name, plan, active_status, guardian_user_id, guardian_phone FROM players;')
    active = all.reject { |p| (p['active_status'] || 'Activo') == 'Baja' }

    by_guardian_uid = Hash.new { |h, k| h[k] = [] }
    by_phone = Hash.new { |h, k| h[k] = [] }

    active.each do |p|
      guid = p['guardian_user_id'].to_s.strip
      by_guardian_uid[guid] << p unless guid.empty?

      ph = normalize_phone_10(p['guardian_phone'])
      by_phone[ph] << p unless ph.empty?
    end

    result = {}
    all.each do |p|
      if (p['active_status'] || 'Activo') == 'Baja'
        result[p['id']] = { is_sibling: false, sibling_names: [] }
        next
      end

      guid = p['guardian_user_id'].to_s.strip
      ph = normalize_phone_10(p['guardian_phone'])
      peers = []
      peers.concat(by_guardian_uid[guid]) if !guid.empty? && by_guardian_uid[guid].length >= 2
      peers.concat(by_phone[ph]) if !ph.empty? && by_phone[ph].length >= 2
      peer_names = peers.uniq { |x| x['id'] }.reject { |x| x['id'] == p['id'] }.map { |x| x['name'] }

      is_sib = !peer_names.empty? || p['plan'].to_s == 'Plan Hermanos'
      result[p['id']] = { is_sibling: is_sib, sibling_names: peer_names }
    end
    result
  end

  def sync_sibling_discounts!(prev_settings = nil)
    settings = get_club_settings
    base_fee = settings[:monthlyFee]
    sib_fee = settings[:siblingFee]
    standard_fees = [base_fee, sib_fee, 400, 300, 1350]
    if prev_settings.is_a?(Hash)
      standard_fees << prev_settings[:monthlyFee].to_i
      standard_fees << prev_settings[:siblingFee].to_i
    end
    standard_fees.uniq!

    all_players = query('SELECT id, name, plan, active_status, guardian_user_id, guardian_phone FROM players;')
    return if all_players.empty?
    sib_map = compute_sibling_map(all_players)

    with_transaction do
      all_players.each do |p|
        next if (p['active_status'] || 'Activo') == 'Baja'
        info = sib_map[p['id']] || { is_sibling: false }
        target_fee = info[:is_sibling] ? sib_fee : base_fee
        latest = find_latest_tuition_row(p['id'])
        if latest && latest['status'] != 'Pagado' && standard_fees.include?(latest['amount'].to_i) && latest['amount'].to_i != target_fee
          exec('UPDATE payments SET amount = ? WHERE id = ?;', [target_fee, latest['id']])
        end
      end
    end
  end

  def ensure_recurring_payments!(only_player_id = nil, today_date = Date.today)
    today_str = today_date.strftime('%Y-%m-%d')
    all_active = query("SELECT id, name, category, plan, active_status, guardian_user_id, guardian_phone FROM players WHERE COALESCE(active_status, 'Activo') != 'Baja';")
    return if all_active.empty?

    sib_map = compute_sibling_map(all_active)
    players = only_player_id ? all_active.select { |p| p['id'] == only_player_id.to_s } : all_active
    return if players.empty?

    settings = nil
    now_iso = Time.now.utc.iso8601

    with_transaction do
      players.each do |pl|
        pid = pl['id']
        latest = find_latest_tuition_row(pid)
        is_sib = (sib_map[pid] && sib_map[pid][:is_sibling]) || false

        if latest.nil?
          settings ||= get_club_settings
          amt = is_sib ? settings[:siblingFee] : settings[:monthlyFee]
          yr, mo = today_str[0, 7].split('-').map(&:to_i)
          m_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
          pay_id = "PAY-#{SecureRandom.hex(4)}"
          folio = generate_unique_folio
          exec(<<~SQL, [pay_id, folio, pid, "Mensualidad #{m_name} #{yr}", pl['category'], today_str[0, 7], today_str, amt, now_iso])
            INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
          SQL
        elsif latest['status'] == 'Pagado'
          paid_at_str = latest['paid_at'].to_s
          due_str = latest['due_date'].to_s
          unless due_str.match?(/\A\d{4}-\d{2}-\d{2}\z/)
            due_str = paid_at_str.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? next_cycle_due_iso(paid_at_str) : next_cycle_due_iso(today_str)
            exec('UPDATE payments SET due_date = ? WHERE id = ?;', [due_str, latest['id']])
          end

          # Al cumplirse los 30 días (today >= due_date), se conserva el recibo pagado
          # y se genera automáticamente el siguiente cobro pendiente con tarifa individual o de hermanos.
          if due_str <= today_str
            settings ||= get_club_settings
            standard_fees = [settings[:monthlyFee], settings[:siblingFee], 400, 300, 1350]
            prev_amt = latest['amount'].to_i
            amt = if prev_amt > 0 && !standard_fees.include?(prev_amt)
                    prev_amt
                  else
                    is_sib ? settings[:siblingFee] : settings[:monthlyFee]
                  end
            yr, mo = due_str[0, 7].split('-').map(&:to_i)
            m_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
            pay_id = "PAY-#{SecureRandom.hex(4)}"
            folio = generate_unique_folio
            exec(<<~SQL, [pay_id, folio, pid, "Mensualidad #{m_name} #{yr}", pl['category'], due_str[0, 7], due_str, amt, now_iso])
              INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
            SQL
          end
        end
      end
    end
  end

  def toggle_player_payment_agenda(player_id, params = {})
    params = {} unless params.is_a?(Hash)
    player = query("SELECT * FROM players WHERE id = #{sql_str(player_id)} LIMIT 1;").first
    return false unless player

    settings = get_club_settings
    default_amt = clamp_int(params['amount'], 1, 500_000, settings[:monthlyFee] || 400)

    raw_paid_at = params['paidAt'].to_s.strip
    clean_paid_at = raw_paid_at.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? raw_paid_at : Date.today.strftime('%Y-%m-%d')
    clean_month = clean_paid_at[0, 7]
    yr, mo = clean_month.split('-').map(&:to_i)
    full_month_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
    clean_concept = "Mensualidad #{full_month_name} #{yr}"

    force_status = params['forceStatus'].to_s.strip
    latest = find_latest_tuition_row(player_id)
    prev_paid = find_latest_paid_tuition_row(player_id, latest ? latest['id'] : nil)

    # La fecha real en que pagaron (paid_at) es solo para registro.
    # Si ya existía un ciclo previo, el próximo cobro se calcula desde la fecha de corte fija
    # del ciclo (no se recorre aunque paguen días después).
    cycle_anchor = if prev_paid
                     if latest && latest['due_date'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
                       latest['due_date'].to_s
                     elsif prev_paid['due_date'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
                       prev_paid['due_date'].to_s
                     else
                       clean_paid_at
                     end
                   else
                     clean_paid_at
                   end
    next_due = next_cycle_due_iso(cycle_anchor)
    today_str = Date.today.strftime('%Y-%m-%d')
    currently_active_paid = latest && latest['status'] == 'Pagado' && latest['due_date'].to_s > today_str
    now_iso = Time.now.utc.iso8601

    if force_status == 'Pendiente' || (force_status.empty? && currently_active_paid)
      if latest && latest['status'] == 'Pagado'
        prev_paid = find_latest_paid_tuition_row(player_id, latest['id'])
        revert_due = if prev_paid && prev_paid['due_date'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
                       prev_paid['due_date']
                     elsif latest['paid_at'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
                       latest['paid_at']
                     else
                       today_str
                     end
        exec(<<~SQL, [revert_due, latest['id']])
          UPDATE payments
          SET status = 'Pendiente',
              due_date = ?,
              paid_amount = 0,
              paid_at = NULL
          WHERE id = ?;
        SQL
      end
    elsif latest && latest['status'] != 'Pagado'
      amt = params.key?('amount') && params['amount'].to_i > 0 ? default_amt : (latest['amount'].to_i > 0 ? latest['amount'].to_i : default_amt)
      exec(<<~SQL)
        UPDATE payments
        SET concept = #{sql_str(clean_concept)},
            billing_month = #{sql_str(clean_month)},
            due_date = #{sql_str(next_due)},
            amount = #{amt},
            paid_amount = #{amt},
            status = 'Pagado',
            method = 'Registrado por Coach',
            rejection_note = '',
            paid_at = #{sql_str(clean_paid_at)}
        WHERE id = #{sql_str(latest['id'])};
      SQL
      exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!(player_id)
    else
      pay_id = "PAY-#{SecureRandom.hex(4)}"
      folio = generate_unique_folio
      exec(<<~SQL)
        INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
        VALUES (
          #{sql_str(pay_id)},
          #{sql_str(folio)},
          #{sql_str(player['id'])},
          #{sql_str(clean_concept)},
          #{sql_str(player['category'])},
          #{sql_str(clean_month)},
          #{sql_str(next_due)},
          #{default_amt},
          #{default_amt},
          'Pagado',
          'Registrado por Coach',
          #{sql_str(clean_paid_at)},
          0,
          #{sql_str(now_iso)}
        );
      SQL
      exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!(player_id)
    end
    true
  end

  def update_player_agenda_meta(player_id, params)
    player = query("SELECT * FROM players WHERE id = #{sql_str(player_id)} LIMIT 1;").first
    return false unless player

    if params.key?('phone')
      clean_phone = params['phone'].to_s.strip[0, 30]
      exec("UPDATE players SET guardian_phone = #{sql_str(clean_phone)} WHERE id = #{sql_str(player_id)};")
    end

    latest = find_latest_tuition_row(player_id)
    due = params['dueDate'].to_s.strip
    has_valid_due = due.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    paid_at = params['paidAt'].to_s.strip
    has_valid_paid_at = paid_at.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    amt = params.key?('amount') ? clamp_int(params['amount'], 1, 500_000, 0) : 0

    if latest
      updates = []
      if has_valid_paid_at
        prev_paid = find_latest_paid_tuition_row(player_id, latest['id'])
        computed_next_due = if has_valid_due
                              due
                            elsif prev_paid && prev_paid['due_date'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
                              next_cycle_due_iso(prev_paid['due_date'])
                            else
                              next_cycle_due_iso(paid_at)
                            end
        yr, mo = paid_at[0, 7].split('-').map(&:to_i)
        full_month_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
        final_amt = amt > 0 ? amt : (latest['amount'].to_i > 0 ? latest['amount'].to_i : 400)
        updates << "paid_at = #{sql_str(paid_at)}"
        updates << "due_date = #{sql_str(computed_next_due)}"
        updates << "billing_month = #{sql_str(paid_at[0, 7])}"
        updates << "concept = #{sql_str("Mensualidad #{full_month_name} #{yr}")}"
        updates << "status = 'Pagado'"
        updates << "amount = #{final_amt}"
        updates << "paid_amount = #{final_amt}"
        updates << "method = 'Registrado por Coach'"
      else
        updates << "due_date = #{sql_str(due)}" if has_valid_due
        if amt > 0
          updates << "amount = #{amt}"
          updates << "paid_amount = #{amt}" if latest['status'] == 'Pagado'
        end
      end
      exec("UPDATE payments SET #{updates.join(', ')} WHERE id = #{sql_str(latest['id'])};") unless updates.empty?
      exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!(player_id) if has_valid_paid_at
    elsif has_valid_due || amt > 0 || has_valid_paid_at
      settings = get_club_settings
      final_amt = amt > 0 ? amt : (settings[:monthlyFee] || 400)
      is_paid = has_valid_paid_at
      final_due = is_paid ? (has_valid_due ? due : next_month_iso(paid_at)) : (has_valid_due ? due : Date.today.strftime('%Y-%m-%d'))
      ref_month = (is_paid ? paid_at : final_due)[0, 7]
      yr, mo = ref_month.split('-').map(&:to_i)
      full_month_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
      pay_id = "PAY-#{SecureRandom.hex(4)}"
      folio = generate_unique_folio
      exec(<<~SQL)
        INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
        VALUES (
          #{sql_str(pay_id)},
          #{sql_str(folio)},
          #{sql_str(player['id'])},
          #{sql_str("Mensualidad #{full_month_name} #{yr}")},
          #{sql_str(player['category'])},
          #{sql_str(ref_month)},
          #{sql_str(final_due)},
          #{final_amt},
          #{is_paid ? final_amt : 0},
          #{sql_str(is_paid ? 'Pagado' : 'Pendiente')},
          #{is_paid ? "'Registrado por Coach'" : 'NULL'},
          #{is_paid ? sql_str(paid_at) : 'NULL'},
          0,
          #{sql_str(Time.now.utc.iso8601)}
        );
      SQL
      exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!(player_id) if is_paid
    end
    true
  end

  def reset_payment_agenda_cycle(params)
    settings = get_club_settings
    amt = clamp_int(params['amount'], 1, 500_000, settings[:monthlyFee] || 400)
    due = params['dueDate'].to_s.strip
    due = Date.today.strftime('%Y-%m-05') unless due.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    clean_month = params['billingMonth'].to_s.strip
    clean_month = due[0, 7] unless clean_month.match?(/\A\d{4}-\d{2}\z/)
    yr, mo = clean_month.split('-').map(&:to_i)
    full_month_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
    concept = params['concept'].to_s.strip[0, 120]
    concept = "Mensualidad #{full_month_name} #{yr}" if concept.empty?

    targets = query("SELECT * FROM players WHERE COALESCE(active_status, 'Activo') = 'Activo';")
    now = Time.now.utc.iso8601
    count = 0

    targets.each_with_index do |p, idx|
      existing = find_monthly_payment_row(p['id'], clean_month)
      if existing
        exec("UPDATE payments SET concept = #{sql_str(concept)}, billing_month = #{sql_str(clean_month)}, due_date = #{sql_str(due)}, amount = #{amt} WHERE id = #{sql_str(existing['id'])};")
      else
        pay_id = "PAY-#{SecureRandom.hex(4)}-#{idx}"
        folio = generate_unique_folio
        exec(<<~SQL)
          INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
          VALUES (#{sql_str(pay_id)}, #{sql_str(folio)}, #{sql_str(p['id'])}, #{sql_str(concept)}, #{sql_str(p['category'])}, #{sql_str(clean_month)}, #{sql_str(due)}, #{amt}, 0, 'Pendiente', NULL, NULL, 0, #{sql_str(now)});
        SQL
      end
      count += 1
    end
    count
  end

  def sync_player_category_relations(player_id, cat)
    return if player_id.to_s.empty? || !ASSIGNABLE_CATEGORIES.include?(cat)

    if VALID_CATEGORIES.include?(cat)
      all_tours = query("SELECT id, status, categories_json FROM tournaments WHERE COALESCE(status, 'Próximo') != 'Finalizado';")
      all_tours.each do |t|
        cats = safe_json_parse(t['categories_json'], [])
        if cats.include?(cat)
          exec('INSERT OR IGNORE INTO tournament_callups (tournament_id, player_id, status) VALUES (?, ?, ?);', [t['id'], player_id.to_s, 'Pendiente'])
        end
      end
    end

    latest_pay = find_latest_tuition_row(player_id)
    if latest_pay.nil?
      settings = get_club_settings
      sib_map = compute_sibling_map
      is_sib = (sib_map[player_id.to_s] && sib_map[player_id.to_s][:is_sibling]) || false
      amt = is_sib ? settings[:siblingFee] : settings[:monthlyFee]
      today_s = Date.today.strftime('%Y-%m-%d')
      yr, mo = today_s[0, 7].split('-').map(&:to_i)
      m_name = SPANISH_FULL_MONTHS[mo] || 'Mes'
      pay_id = "PAY-#{SecureRandom.hex(4)}"
      folio = generate_unique_folio
      exec(<<~SQL, [pay_id, folio, player_id.to_s, "Mensualidad #{m_name} #{yr}", cat, today_s[0, 7], today_s, amt, Time.now.utc.iso8601])
        INSERT INTO payments (id, folio, player_id, concept, category, billing_month, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'Pendiente', NULL, NULL, 0, ?);
      SQL
    else
      exec("UPDATE payments SET category = #{sql_str(cat)} WHERE player_id = #{sql_str(player_id)} AND status != 'Pagado';")
    end

    # 3. Keep linked user's category_requested synced
    exec("UPDATE users SET category_requested = #{sql_str(cat)} WHERE player_id = #{sql_str(player_id)} AND role != 'coach';")
  end

  def insert_player(name:, category:, position:, level:, plan:, guardian_name:, guardian_phone:, guardian_user_id: nil, medical_notes: '', birth_date: '', jersey: nil)
    clean_name = name.to_s.strip[0, 100]
    return nil if clean_name.empty?
    pid = "p-#{SecureRandom.hex(4)}"
    initials = initials_for(clean_name)
    j_num = normalize_jersey_value(jersey)
    cat = ASSIGNABLE_CATEGORIES.include?(category) ? category : 'Por definir'
    lvl = %w[Inicial Intermedio Avanzado].include?(level) ? level : 'Inicial'
    pl = plan.to_s == 'Plan Hermanos' ? 'Plan Hermanos' : 'Mensualidad Individual'
    pos = position.to_s.strip[0, 40]
    pos = 'Por definir' if pos.empty?
    guid = guardian_user_id.to_s.strip
    guid = nil if guid.empty?
    gname = guardian_name.to_s.strip[0, 100]
    gphone = guardian_phone.to_s.strip[0, 30]
    if guid
      parent_u = query('SELECT name, phone FROM users WHERE id = ? LIMIT 1;', [guid]).first
      if parent_u
        gname = parent_u['name'].to_s if gname.empty? || gname == 'Por definir'
        gphone = parent_u['phone'].to_s if gphone.empty?
      end
    end
    gname = 'Por definir' if gname.empty?
    med = medical_notes.to_s.strip[0, 250]
    bdate = birth_date.to_s.strip[0, 20]

    skills = { drible: 76, tiro: 75, pases: 76, defensa: 78, fisico: 77, decisiones: 76 }
    now = Time.now.utc.iso8601
    exec(<<~SQL)
      INSERT INTO players (id, name, initials, jersey, category, position, level, plan, active_status, medical_notes, birth_date, guardian_name, guardian_phone, guardian_user_id, attendance_rate, streak, rating, skills_json, coach_note, created_at)
      VALUES (
        #{sql_str(pid)},
        #{sql_str(clean_name)},
        #{sql_str(initials)},
        #{sql_str(j_num)},
        #{sql_str(cat)},
        #{sql_str(pos)},
        #{sql_str(lvl)},
        #{sql_str(pl)},
        'Activo',
        #{sql_str(med)},
        #{sql_str(bdate)},
        #{sql_str(gname)},
        #{sql_str(gphone)},
        #{sql_str(guid)},
        100,
        0,
        76,
        #{sql_str(JSON.generate(skills))},
        'Jugador integrado al plantel.',
        #{sql_str(now)}
      );

      INSERT INTO player_evaluations (id, player_id, rating, skills_json, coach_note, coach_name, created_at)
      VALUES (
        #{sql_str("ev-init-#{pid}")},
        #{sql_str(pid)},
        76,
        #{sql_str(JSON.generate(skills))},
        'Ingreso inicial al plantel NMG Academy.',
        'Sistema NMG',
        #{sql_str(now)}
      );
    SQL
    sync_player_category_relations(pid, cat)
    sync_sibling_discounts!
    pid
  end

  def update_player(player_id, params)
    existing = query("SELECT * FROM players WHERE id = #{sql_str(player_id)} LIMIT 1;").first
    return false unless existing

    name = params['name'].to_s.strip[0, 100]
    name = existing['name'] if name.empty?
    jersey = params.key?('jersey') ? normalize_jersey_value(params['jersey']) : existing['jersey']
    cat = ASSIGNABLE_CATEGORIES.include?(params['category']) ? params['category'] : existing['category']
    pos = params['position'].to_s.strip[0, 40]
    pos = existing['position'] if pos.empty?
    lvl = %w[Inicial Intermedio Avanzado].include?(params['level']) ? params['level'] : existing['level']
    pl = if params.key?('plan')
           params['plan'].to_s == 'Plan Hermanos' ? 'Plan Hermanos' : 'Mensualidad Individual'
         else
           existing['plan']
         end
    act = ['Activo', 'Baja'].include?(params['activeStatus']) ? params['activeStatus'] : (existing['active_status'] || 'Activo')
    guid = if params.key?('guardianUserId')
             raw_guid = params['guardianUserId'].to_s.strip
             raw_guid.empty? ? nil : raw_guid
           else
             existing['guardian_user_id']
           end
    gname = params.key?('guardianName') ? params['guardianName'].to_s.strip[0, 100] : existing['guardian_name'].to_s
    gphone = params.key?('guardianPhone') ? params['guardianPhone'].to_s.strip[0, 30] : existing['guardian_phone'].to_s
    if guid
      parent_u = query('SELECT name, phone FROM users WHERE id = ? LIMIT 1;', [guid]).first
      if parent_u
        gname = parent_u['name'].to_s if gname.empty? || gname == 'Por definir'
        gphone = parent_u['phone'].to_s if gphone.empty?
      end
    end
    med = params.key?('medicalNotes') ? params['medicalNotes'].to_s.strip[0, 250] : existing['medical_notes'].to_s
    med = '' if act == 'Baja'
    bdate = params.key?('birthDate') ? params['birthDate'].to_s.strip[0, 20] : existing['birth_date'].to_s

    exec(<<~SQL, [name, initials_for(name), jersey, cat, pos, lvl, pl, act, gname, gphone, guid, med, bdate, player_id.to_s])
      UPDATE players
      SET name = ?,
          initials = ?,
          jersey = ?,
          category = ?,
          position = ?,
          level = ?,
          plan = ?,
          active_status = ?,
          guardian_name = ?,
          guardian_phone = ?,
          guardian_user_id = ?,
          medical_notes = ?,
          birth_date = ?
      WHERE id = ?;
    SQL
    sync_player_category_relations(player_id, cat) if act == 'Activo'
    sync_sibling_discounts!
    true
  end

  def update_own_player_profile(user, player_id, params)
    return false unless can_manage_player?(user, player_id)
    existing = query('SELECT * FROM players WHERE id = ? LIMIT 1;', [player_id.to_s]).first
    return false unless existing

    cat = approved_coach?(user) && ASSIGNABLE_CATEGORIES.include?(params['category']) ? params['category'] : existing['category']
    pos = params['position'].to_s.strip[0, 40]
    pos = existing['position'] if pos.empty?
    jersey = params.key?('jersey') ? normalize_jersey_value(params['jersey']) : existing['jersey']
    bdate = params.key?('birthDate') ? params['birthDate'].to_s.strip[0, 20] : existing['birth_date'].to_s
    med = params.key?('medicalNotes') ? params['medicalNotes'].to_s.strip[0, 250] : existing['medical_notes'].to_s
    med = '' if existing['active_status'] == 'Baja'
    gname = params.key?('guardianName') ? params['guardianName'].to_s.strip[0, 100] : existing['guardian_name'].to_s
    gname = existing['guardian_name'] if gname.empty?
    gphone = (approved_coach?(user) && params.key?('guardianPhone')) ? params['guardianPhone'].to_s.strip[0, 30] : existing['guardian_phone'].to_s

    with_transaction do
      exec(<<~SQL, [cat, pos, jersey, bdate, med, gname, gphone, player_id.to_s])
        UPDATE players
        SET category = ?,
            position = ?,
            jersey = ?,
            birth_date = ?,
            medical_notes = ?,
            guardian_name = ?,
            guardian_phone = ?
        WHERE id = ?;
      SQL

      if user['role'] == 'player'
        exec('UPDATE users SET category_requested = ? WHERE id = ?;', [cat, user['id']])
      end

      sync_player_category_relations(player_id, cat)
      sync_sibling_discounts!
    end
    true
  end

  def delete_player(player_id)
    with_transaction do
      pid = player_id.to_s
      exec('DELETE FROM attendance_records WHERE player_id = ?;', [pid])
      exec('DELETE FROM player_evaluations WHERE player_id = ?;', [pid])
      exec('DELETE FROM tournament_callups WHERE player_id = ?;', [pid])
      exec('DELETE FROM payments WHERE player_id = ?;', [pid])
      exec('UPDATE users SET player_id = NULL WHERE player_id = ?;', [pid])
      exec('DELETE FROM players WHERE id = ?;', [pid])
    end
    sync_sibling_discounts!
    true
  end

  def evaluate_player(coach_user, player_id, skills, coach_note)
    return nil unless skills.is_a?(Hash)
    normalized = {}
    SKILL_KEYS.each { |k| normalized[k] = clamp_int(skills[k], 1, 100, 75) }
    avg = (normalized.values.sum.to_f / SKILL_KEYS.length).round
    note = coach_note.to_s.strip[0, 600]
    now = Time.now.utc.iso8601
    ev_id = "ev-#{SecureRandom.hex(4)}"
    cname = coach_user ? coach_user['name'].to_s : 'Coach NMG'

    exec(<<~SQL)
      UPDATE players
      SET skills_json = #{sql_str(JSON.generate(normalized))},
          rating = #{avg},
          coach_note = #{sql_str(note)}
      WHERE id = #{sql_str(player_id)};

      INSERT INTO player_evaluations (id, player_id, rating, skills_json, coach_note, coach_name, created_at)
      VALUES (
        #{sql_str(ev_id)},
        #{sql_str(player_id)},
        #{avg},
        #{sql_str(JSON.generate(normalized))},
        #{sql_str(note)},
        #{sql_str(cname)},
        #{sql_str(now)}
      );
    SQL
    avg
  end

  def format_date_range_es(start_iso, end_iso)
    s_ok = start_iso.to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    e_ok = end_iso.to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    return '' unless s_ok

    sd = Date.parse(start_iso)
    s_mon = SPANISH_MONTHS[sd.month] || ''
    if !e_ok || end_iso == start_iso
      return "#{sd.day} #{s_mon} #{sd.year}"
    end

    ed = Date.parse(end_iso)
    e_mon = SPANISH_MONTHS[ed.month] || ''
    if sd.year == ed.year && sd.month == ed.month
      "#{sd.day} – #{ed.day} #{s_mon} #{sd.year}"
    elsif sd.year == ed.year
      "#{sd.day} #{s_mon} – #{ed.day} #{e_mon} #{sd.year}"
    else
      "#{sd.day} #{s_mon} #{sd.year} – #{ed.day} #{e_mon} #{ed.year}"
    end
  rescue StandardError
    start_iso.to_s
  end

  def create_tournament(params)
    tid = "T-#{SecureRandom.hex(3).upcase}"
    name = params['name'].to_s.strip[0, 120]
    return nil if name.empty?
    organizer = params['organizer'].to_s.strip[0, 100]
    organizer = 'NMG Academy' if organizer.empty?

    raw_start = params['startDate'].to_s.strip
    start_date = raw_start.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? raw_start : ''
    raw_end = params['endDate'].to_s.strip
    end_date = raw_end.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? raw_end : ''
    end_date = start_date if !start_date.empty? && !end_date.empty? && end_date < start_date

    dates = params['dates'].to_s.strip[0, 80]
    if dates.empty?
      dates = start_date.empty? ? 'Por confirmar' : format_date_range_es(start_date, end_date)
    end

    description = params['description'].to_s.strip[0, 500]
    venue = params['venue'].to_s.strip[0, 100]
    venue = 'Cancha Deportivo Sedena Huizachal' if venue.empty?
    fee = clamp_int(params['feePerPlayer'], 0, 50_000, 0)
    cats = Array(params['categories']).select { |c| VALID_CATEGORIES.include?(c) }
    cats = ['U14'] if cats.empty?

    exec(<<~SQL, [tid, name, organizer, dates, start_date, end_date, description, venue, 'Próximo', JSON.generate(cats), fee])
      INSERT INTO tournaments (id, name, organizer, dates, start_date, end_date, description, venue, status, categories_json, fee_per_player)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    SQL

    eligible = query("SELECT id FROM players WHERE category IN (#{cats.map { |c| sql_str(c) }.join(',')}) AND COALESCE(active_status, 'Activo') = 'Activo';")
    eligible.each do |p|
      exec('INSERT OR IGNORE INTO tournament_callups (tournament_id, player_id, status) VALUES (?, ?, ?);', [tid, p['id'], 'Pendiente'])
    end
    unless organizer == 'Juegos Amistosos NMG'
      uids = user_ids_for_categories(cats)
      record_push_history('Entrenamiento hoy · NMG Academy', "#{s['title']} a las #{s['time']} en #{s['venue']}.", kind: 'auto', sent_by: 'Recordatorio automático', recipients_count: uids.length)
      dispatch_push_async(uids, {
        title: 'Nuevo torneo NMG Academy',
        body: "#{name} (#{cats.join(', ')}) · #{dates}",
        url: '/',
        tag: "tour-#{tid}"
      })
    end
    tid
  end

  def create_match(tournament_id, params)
    if tournament_id == '__friendly__'
      existing_friendly = query("SELECT id, categories_json FROM tournaments WHERE organizer = 'Juegos Amistosos NMG' AND COALESCE(status, 'Próximo') != 'Finalizado' ORDER BY id DESC LIMIT 1;").first
      cat_req = VALID_CATEGORIES.include?(params['category']) ? params['category'] : 'U14'
      if existing_friendly
        tournament_id = existing_friendly['id']
        cur_cats = safe_json_parse(existing_friendly['categories_json'], [])
        unless cur_cats.include?(cat_req)
          cur_cats << cat_req
          exec('UPDATE tournaments SET categories_json = ? WHERE id = ?;', [JSON.generate(cur_cats), tournament_id])
        end
      else
        tournament_id = create_tournament(
          'name' => 'Juegos y Partidos Amistosos',
          'organizer' => 'Juegos Amistosos NMG',
          'dates' => 'Temporada activa',
          'venue' => params['court'].to_s.strip.empty? ? 'Cancha Deportivo Sedena Huizachal' : params['court'].to_s.strip,
          'feePerPlayer' => 0,
          'categories' => [cat_req]
        )
      end
    end

    t = query('SELECT id FROM tournaments WHERE id = ? LIMIT 1;', [tournament_id.to_s]).first
    return nil unless t
    mid = "M-#{SecureRandom.hex(3).upcase}"
    rival = params['rival'].to_s.strip[0, 100]
    return nil if rival.empty?
    cat = VALID_CATEGORIES.include?(params['category']) ? params['category'] : 'U14'
    raw_date = params['date'].to_s.strip[0, 40]
    date_iso = raw_date.match?(/\A\d{4}-\d{2}-\d{2}\z/) ? raw_date : ''
    date_label = if !date_iso.empty?
                   d_obj = Date.parse(date_iso)
                   "#{format_spanish_date(date_iso)} #{d_obj.year}"
                 else
                   raw_date.empty? ? 'Por confirmar' : raw_date
                 end
    time = params['time'].to_s.strip[0, 30]
    time = '10:00' if time.empty?
    court = params['court'].to_s.strip[0, 60]
    court = 'Cancha 1' if court.empty?
    description = params['description'].to_s.strip[0, 500]

    exec(<<~SQL, [mid, tournament_id.to_s, cat, rival, date_label, date_iso, time, court, description])
      INSERT INTO tournament_matches (id, tournament_id, category, rival, date, date_iso, time, court, description, nmg_score, rival_score, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'Programado');
    SQL
    uids = user_ids_for_categories([cat])
    dispatch_push_async(uids, {
      title: "Nuevo partido #{cat}",
      body: "NMG vs #{rival} · #{date_label} #{time} (#{court})",
      url: '/',
      tag: "match-#{mid}"
    })
    mid
  end

  def set_callup(user, tournament_id, player_id, status)
    return false unless can_manage_player?(user, player_id)
    clean = %w[Confirmado Pendiente Baja].include?(status) ? status : 'Pendiente'
    exec(<<~SQL)
      INSERT INTO tournament_callups (tournament_id, player_id, status)
      VALUES (#{sql_str(tournament_id)}, #{sql_str(player_id)}, #{sql_str(clean)})
      ON CONFLICT(tournament_id, player_id) DO UPDATE SET status = #{sql_str(clean)};
    SQL
    if %w[not_going excuse_request].include?(clean)
      coaches = query("SELECT id FROM users WHERE role = 'coach' AND status = 'approved';").map { |u| u['id'] }
      pl = query('SELECT name FROM players WHERE id = ? LIMIT 1;', [player_id.to_s]).first
      pname = pl ? pl['name'] : 'Un alumno'
      msg = final_note.empty? ? "#{pname} avisó que no podrá asistir." : "#{pname}: #{final_note}"
      dispatch_push_async(coaches, {
        title: clean == 'excuse_request' ? 'Justificante de falta' : 'Aviso de inasistencia',
        body: msg,
        url: '/',
        tag: "rsvp-#{session_id}-#{player_id}"
      })
    end
    true
  end

  def update_match_score(match_id, nmg_score, rival_score)
    s1 = clamp_int(nmg_score, 0, 300, 0)
    s2 = clamp_int(rival_score, 0, 300, 0)
    exec(<<~SQL)
      UPDATE tournament_matches
      SET nmg_score = #{s1},
          rival_score = #{s2},
          status = 'Finalizado'
      WHERE id = #{sql_str(match_id)};
    SQL
  end

  def delete_match(match_id)
    exec("DELETE FROM tournament_matches WHERE id = #{sql_str(match_id)};")
  end

  def delete_tournament(tournament_id)
    exec("DELETE FROM tournament_matches WHERE tournament_id = #{sql_str(tournament_id)};")
    exec("DELETE FROM tournament_callups WHERE tournament_id = #{sql_str(tournament_id)};")
    exec("DELETE FROM tournaments WHERE id = #{sql_str(tournament_id)};")
  end

  private

  def safe_json_parse(raw, fallback)
    return fallback if raw.nil? || raw.to_s.strip.empty?
    JSON.parse(raw)
  rescue JSON::ParserError
    fallback
  end

  def sanitize_user(u)
    {
      id: u['id'],
      name: u['name'],
      email: u['email'],
      phone: u['phone'],
      role: u['role'],
      categoryRequested: u['category_requested'],
      childName: u['child_name'],
      status: u['status'],
      playerId: u['player_id'],
      createdAt: u['created_at']
    }
  end

  def allowed_player_ids_for(user)
    return [] unless user && user['status'] == 'approved'
    if user['role'] == 'parent'
      ids = []
      ids << user['player_id'] if user['player_id'] && !user['player_id'].empty?
      by_uid = query('SELECT id FROM players WHERE guardian_user_id = ?;', [user['id'].to_s])
      by_uid.each { |r| ids << r['id'] }
      ids.uniq
    elsif user['role'] == 'player'
      user['player_id'] && !user['player_id'].empty? ? [user['player_id']] : []
    else
      []
    end
  end

  def build_reaction_obj(emoji, key, rows, user_id)
    matching = rows.select { |r| r['reaction_key'] == key }
    {
      emoji: emoji,
      count: matching.length,
      active: matching.any? { |r| r['user_id'] == user_id }
    }
  end

  def normalize_jersey_value(raw)
    cleaned = raw.to_s.gsub(/-+/, '').strip
    (cleaned.empty? || cleaned.downcase == 'por definir') ? '--' : cleaned[0, 4]
  end

  def initials_for(name)
    parts = name.to_s.strip.split(/\s+/)
    ((parts[0]&.[](0) || 'N') + (parts[1]&.[](0) || parts[0]&.[](1) || 'M')).upcase
  end

  def role_display(role)
    case role
    when 'coach' then 'Maestro / Coach'
    when 'parent' then 'Padre / Tutor'
    else 'Alumno'
    end
  end

  def format_spanish_date(iso_date)
    d = Date.parse(iso_date.to_s)
    "#{SPANISH_DAYS[d.wday]} #{d.day} #{SPANISH_MONTHS[d.month]}"
  rescue StandardError
    iso_date.to_s
  end

  def format_session_date_label(iso_date, fallback = '')
    d = Date.parse(iso_date.to_s)
    base = "#{SPANISH_DAYS[d.wday]} #{d.day} #{SPANISH_MONTHS[d.month]}"
    return "Hoy · #{base}" if d == Date.today
    return "Mañana · #{base}" if d == Date.today + 1
    base
  rescue StandardError
    fallback.to_s
  end

  def format_relative(iso_str)
    t = Time.parse(iso_str.to_s)
    diff = (Time.now - t).to_i
    return 'Justo ahora' if diff < 60
    return "Hace #{diff / 60} min" if diff < 3600
    return "Hace #{diff / 3600} h" if diff < 86_400
    t.strftime('%d %b · %H:%M')
  rescue StandardError
    iso_str.to_s
  end

  def valid_image_magic_bytes?(raw, ext)
    case ext
    when 'png'
      raw.bytesize >= 8 && raw.byteslice(0, 8) == "\x89PNG\r\n\x1A\n".b
    when 'jpg'
      raw.bytesize >= 3 && raw.byteslice(0, 3) == "\xFF\xD8\xFF".b
    when 'webp'
      raw.bytesize >= 12 && raw.byteslice(0, 4) == 'RIFF'.b && raw.byteslice(8, 4) == 'WEBP'.b
    else
      false
    end
  end

  def save_uploaded_image(data_url)
    return nil if data_url.nil? || data_url.empty?
    return nil unless data_url =~ /\Adata:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+\/=\s]+)\z/m
    ext = Regexp.last_match(1) == 'jpeg' ? 'jpg' : Regexp.last_match(1)
    raw = Base64.decode64(Regexp.last_match(2))
    return nil if raw.bytesize.zero? || raw.bytesize > 5_000_000
    return nil unless valid_image_magic_bytes?(raw, ext)
    filename = "post-#{SecureRandom.hex(6)}.#{ext}"
    File.binwrite(File.join(UPLOADS_DIR, filename), raw)
    "/uploads/#{filename}"
  end

  def cleanup_expired_tokens
    cutoff = (Time.now - TOKEN_TTL_SECONDS).utc.iso8601
    exec('DELETE FROM auth_tokens WHERE created_at < ?;', [cutoff])
  end

  def ensure_column(table, col, col_def)
    cols = query("PRAGMA table_info(#{table});").map { |c| c['name'] }
    exec("ALTER TABLE #{table} ADD COLUMN #{col} #{col_def};") unless cols.include?(col)
  end

  def ensure_default_settings
    DEFAULT_SETTINGS.each do |k, v|
      exec("INSERT OR IGNORE INTO club_settings (key, value) VALUES (#{sql_str(k)}, #{sql_str(v)});")
    end
  end

  def run_migrations
    ensure_column('players', 'guardian_user_id', 'TEXT')
    ensure_column('players', 'active_status', "TEXT DEFAULT 'Activo'")
    ensure_column('players', 'medical_notes', "TEXT DEFAULT ''")
    ensure_column('players', 'birth_date', "TEXT DEFAULT ''")
    ensure_column('payments', 'proof_image_url', 'TEXT')
    ensure_column('payments', 'rejection_note', "TEXT DEFAULT ''")
    ensure_column('payments', 'billing_month', "TEXT DEFAULT ''")
    ensure_column('users', 'reset_requested', 'INTEGER DEFAULT 0')
    ensure_column('users', 'registration_meta_json', "TEXT DEFAULT '{}'")
    ensure_column('users', 'privacy_accepted_at', 'TEXT')
    ensure_column('users', 'privacy_version', 'TEXT')
    ensure_column('post_comments', 'user_id', 'TEXT')
    ensure_column('tournaments', 'start_date', "TEXT DEFAULT ''")
    ensure_column('tournaments', 'end_date', "TEXT DEFAULT ''")
    ensure_column('tournaments', 'description', "TEXT DEFAULT ''")
    ensure_column('tournament_matches', 'date_iso', "TEXT DEFAULT ''")
    ensure_column('tournament_matches', 'description', "TEXT DEFAULT ''")
    ensure_column('attendance_records', 'rsvp_note', "TEXT DEFAULT ''")

    exec(<<~SQL)
      UPDATE payments
      SET billing_month = substr(due_date, 1, 7)
      WHERE COALESCE(billing_month, '') = ''
        AND due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]*';
      CREATE INDEX IF NOT EXISTS idx_payments_month ON payments(billing_month);
    SQL

    # Solo rellenar due_date si falta o no tiene formato ISO (respetar fechas de corte fijas aunque paguen tarde)
    paid_rows = query("SELECT id, paid_at, due_date FROM payments WHERE status = 'Pagado' AND paid_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';")
    paid_rows.each do |pr|
      unless pr['due_date'].to_s.match?(/\A\d{4}-\d{2}-\d{2}\z/)
        exec("UPDATE payments SET due_date = ? WHERE id = ?;", [next_cycle_due_iso(pr['paid_at']), pr['id']])
      end
    end

    exec(<<~SQL)
      CREATE INDEX IF NOT EXISTS idx_tokens_user ON auth_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_players_guardian ON players(guardian_user_id);
      CREATE INDEX IF NOT EXISTS idx_players_category ON players(category);
      CREATE INDEX IF NOT EXISTS idx_evals_player ON player_evaluations(player_id);
      CREATE INDEX IF NOT EXISTS idx_payments_player ON payments(player_id);
      CREATE INDEX IF NOT EXISTS idx_att_session ON attendance_records(session_id);
      CREATE INDEX IF NOT EXISTS idx_comments_post ON post_comments(post_id);
      CREATE INDEX IF NOT EXISTS idx_reactions_post ON post_reactions(post_id);
    SQL

    exec("UPDATE players SET guardian_user_id = 'usr-parent-1' WHERE id IN ('p1', 'p2') AND guardian_user_id IS NULL;")
    approved_parents = query("SELECT id, player_id FROM users WHERE role = 'parent' AND status = 'approved' AND player_id IS NOT NULL;")
    approved_parents.each do |u|
      exec("UPDATE players SET guardian_user_id = #{sql_str(u['id'])} WHERE id = #{sql_str(u['player_id'])} AND guardian_user_id IS NULL;")
    end

    # Backfill automatic category sync (payments & tournament callups) for any active player missing them
    active_players_all = query("SELECT id, category FROM players WHERE COALESCE(active_status, 'Activo') = 'Activo';")
    active_players_all.each do |pl|
      sync_player_category_relations(pl['id'], pl['category'])
    end

    exec("UPDATE players SET jersey = REPLACE(jersey, '-', '') WHERE jersey LIKE '%-%' AND jersey != '--' AND LENGTH(REPLACE(jersey, '-', '')) > 0;")
    ensure_recurring_payments!
    recalculate_category_attendance!(nil)
  end

  def setup_schema
    exec(<<~SQL)
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS club_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        phone TEXT,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        category_requested TEXT,
        child_name TEXT,
        status TEXT NOT NULL,
        player_id TEXT,
        reset_requested INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS auth_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_reminders_sent (
        reminder_key TEXT PRIMARY KEY,
        sent_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_notifications_history (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        kind TEXT DEFAULT 'manual',
        sent_by TEXT DEFAULT '',
        recipients_count INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        initials TEXT NOT NULL,
        jersey TEXT,
        category TEXT NOT NULL,
        position TEXT,
        level TEXT,
        plan TEXT,
        active_status TEXT DEFAULT 'Activo',
        medical_notes TEXT DEFAULT '',
        birth_date TEXT DEFAULT '',
        guardian_name TEXT,
        guardian_phone TEXT,
        guardian_user_id TEXT,
        attendance_rate INTEGER DEFAULT 100,
        streak INTEGER DEFAULT 0,
        rating INTEGER DEFAULT 75,
        skills_json TEXT,
        coach_note TEXT,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS player_evaluations (
        id TEXT PRIMARY KEY,
        player_id TEXT NOT NULL,
        rating INTEGER NOT NULL,
        skills_json TEXT NOT NULL,
        coach_note TEXT,
        coach_name TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        date TEXT NOT NULL,
        date_label TEXT,
        time TEXT,
        venue TEXT,
        coach TEXT,
        drop_in_fee INTEGER DEFAULT 180,
        status TEXT
      );
      CREATE TABLE IF NOT EXISTS attendance_records (
        session_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        status TEXT,
        rsvp TEXT,
        rsvp_note TEXT,
        PRIMARY KEY (session_id, player_id)
      );
      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        folio TEXT NOT NULL,
        player_id TEXT NOT NULL,
        concept TEXT NOT NULL,
        category TEXT,
        due_date TEXT,
        amount INTEGER NOT NULL,
        paid_amount INTEGER DEFAULT 0,
        status TEXT NOT NULL,
        method TEXT,
        paid_at TEXT,
        proof_image_url TEXT,
        rejection_note TEXT DEFAULT '',
        reminder_sent INTEGER DEFAULT 0,
        created_at TEXT
      );
      CREATE TABLE IF NOT EXISTS posts (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_initials TEXT NOT NULL,
        author_role TEXT NOT NULL,
        tag TEXT NOT NULL,
        pinned INTEGER DEFAULT 0,
        body TEXT NOT NULL,
        image_url TEXT,
        poll_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS post_reactions (
        post_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        reaction_key TEXT NOT NULL,
        PRIMARY KEY (post_id, user_id, reaction_key)
      );
      CREATE TABLE IF NOT EXISTS post_comments (
        id TEXT PRIMARY KEY,
        post_id TEXT NOT NULL,
        user_id TEXT,
        author_name TEXT NOT NULL,
        author_initials TEXT NOT NULL,
        author_role TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tournaments (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        organizer TEXT,
        dates TEXT,
        venue TEXT,
        status TEXT,
        categories_json TEXT,
        fee_per_player INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS tournament_callups (
        tournament_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        status TEXT NOT NULL,
        PRIMARY KEY (tournament_id, player_id)
      );
      CREATE TABLE IF NOT EXISTS tournament_matches (
        id TEXT PRIMARY KEY,
        tournament_id TEXT NOT NULL,
        category TEXT NOT NULL,
        rival TEXT NOT NULL,
        date TEXT,
        time TEXT,
        court TEXT,
        nmg_score INTEGER,
        rival_score INTEGER,
        status TEXT
      );
    SQL
  end

  def ensure_default_coaches!
    now = Time.now.utc.iso8601
    [
      ['usr-coach-jp', 'Juan Pablo Amezcua', '5529496393@wa.nmg.local', '5529496393', 'nmg2026jp'],
      ['usr-coach-sebas', 'Sebastián Alcántara', '5581762605@wa.nmg.local', '5581762605', 'nmg2026sebas']
    ].each do |uid, name, email, phone, pw|
      existing = find_user_by_identifier(phone) || find_user_by_identifier(email)
      next if existing

      exec(<<~SQL, [uid, name, email, phone, hash_password(pw), 'coach', 'Todas', '', 'approved', nil, 0, now])
        INSERT OR IGNORE INTO users (id, name, email, phone, password_hash, role, category_requested, child_name, status, player_id, reset_requested, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      SQL
    end
  end

  def seed_if_empty
    cnt = query('SELECT COUNT(*) AS c FROM users;').first['c'].to_i
    return if cnt > 0

    now = Time.now.utc.iso8601
    admin_email = (ENV['NMG_ADMIN_EMAIL'] && !ENV['NMG_ADMIN_EMAIL'].strip.empty?) ? ENV['NMG_ADMIN_EMAIL'].strip.downcase : 'coach@nmgacademy.mx'
    env_pw = ENV['NMG_ADMIN_PASSWORD'].to_s
    generated_pw = nil
    admin_pw_plain = if env_pw.length >= 6
                       env_pw
                     else
                       generated_pw = SecureRandom.hex(8)
                       generated_pw
                     end
    admin_pw_hash = hash_password(admin_pw_plain)

    exec(<<~SQL, ['usr-coach-1', 'Sebastián Alcántara', admin_email, '', admin_pw_hash, 'coach', 'Todas', '', 'approved', nil, 0, now])
      INSERT INTO users (id, name, email, phone, password_hash, role, category_requested, child_name, status, player_id, reset_requested, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    SQL

    if generated_pw
      puts "[NMG Academy] Cuenta inicial de Coach creada (#{admin_email}). Clave generada (se muestra una sola vez): #{generated_pw}"
    end

    return unless ENV['NMG_SEED_DEMO'] == '1'

    demo_pw = hash_password(ENV['NMG_DEMO_PASSWORD'].to_s.length >= 6 ? ENV['NMG_DEMO_PASSWORD'] : SecureRandom.hex(8))
    exec(<<~SQL, [demo_pw, now, demo_pw, now, demo_pw, (Time.now - 1800).utc.iso8601])
      INSERT INTO users (id, name, email, phone, password_hash, role, category_requested, child_name, status, player_id, reset_requested, created_at) VALUES
        ('usr-parent-1', 'Laura Ramírez', 'laura@nmgacademy.mx', '55 3912 4821', ?, 'parent', 'U14', 'Sofía Ramírez', 'approved', 'p1', 0, ?),
        ('usr-player-1', 'Sofía Ramírez', 'sofia@nmgacademy.mx', '55 3912 4821', ?, 'player', 'U14', '', 'approved', 'p1', 0, ?),
        ('usr-pending-1', 'Andrea Velasco', 'andrea.velasco@gmail.com', '55 8814 3092', ?, 'parent', 'U12', 'Lucas Velasco', 'pending', NULL, 0, ?);
    SQL

    players_seed = [
      ['p1', 'Sofía Ramírez', 'SR', '11', 'U14', 'Base / PG', 'Intermedio', 'Mensualidad Pro', 'Laura Ramírez', '55 3912 4821', 'usr-parent-1', 88, 6, 84, { drible: 82, tiro: 85, pases: 80, defensa: 90, fisico: 83, decisiones: 84 }, 'Buena lectura de pick & roll. Seguir trabajando tiro tras bote.', 'Sin alergias · Sangre O+'],
      ['p2', 'Diego Ramírez', 'DR', '24', 'U12', 'Alero / SF', 'Avanzado', 'Mensualidad Pro', 'Laura Ramírez', '55 3912 4821', 'usr-parent-1', 94, 11, 89, { drible: 88, tiro: 87, pases: 85, defensa: 91, fisico: 92, decisiones: 89 }, 'Gran intensidad defensiva en 1v1 y comunicación constante.', 'Sin alergias · Sangre O+'],
      ['p3', 'Mateo Hernández', 'MH', '7', 'U14', 'Escolta / SG', 'Intermedio', 'Por sesión', 'Carlos Hernández', '55 2190 9130', nil, 76, 2, 79, { drible: 80, tiro: 84, pases: 75, defensa: 76, fisico: 81, decisiones: 78 }, 'Buen porcentaje desde el perímetro. Reforzar desplazamiento lateral.', 'Asma leve (trae inhalador)'],
      ['p4', 'Valentina Cruz', 'VC', '15', 'U14', 'Ala-Pívot / PF', 'Avanzado', 'Mensualidad Pro', 'Mariana Cruz', '55 7710 3319', nil, 92, 8, 87, { drible: 78, tiro: 82, pases: 84, defensa: 92, fisico: 90, decisiones: 88 }, 'Sólido dominio del rebote defensivo y cierre de pintura.', 'Sin observaciones médicas'],
      ['p5', 'Emiliano Torres', 'ET', '3', 'U16', 'Base / PG', 'Avanzado', 'Mensualidad Pro', 'Patricia Torres', '55 6012 7704', nil, 96, 14, 91, { drible: 93, tiro: 88, pases: 92, defensa: 89, fisico: 90, decisiones: 94 }, 'Excelente control de ritmo en cierres de partido.', 'Vendaje preventivo tobillo derecho'],
      ['p6', 'Camila Mendoza', 'CM', '9', 'U12', 'Escolta / SG', 'Inicial', 'Por sesión', 'Roberto Mendoza', '55 4490 6120', nil, 64, 0, 72, { drible: 74, tiro: 70, pases: 72, defensa: 73, fisico: 75, decisiones: 69 }, '2 faltas recientes; contactar familia para revisar horario.', 'Sin alergias'],
      ['p7', 'Sebastián Ortiz', 'SO', '32', 'U16', 'Pívot / C', 'Avanzado', 'Mensualidad Pro', 'Andrés Ortiz', '55 5109 5082', nil, 89, 5, 86, { drible: 74, tiro: 81, pases: 83, defensa: 91, fisico: 93, decisiones: 85 }, 'Muy buen timing para bloqueos y continuación al aro.', 'Sin alergias'],
      ['p8', 'Lucía Navarro', 'LN', '5', 'U10', 'Base / PG', 'Inicial', 'Mensualidad Pro', 'Elena Navarro', '55 1102 1945', nil, 90, 4, 76, { drible: 79, tiro: 74, pases: 78, defensa: 75, fisico: 77, decisiones: 73 }, 'Rápida progresión en fundamentos de pase y bandeja.', 'Sin alergias'],
      ['p9', 'Renata Morales', 'RM', '14', 'U14', 'Alero / SF', 'Intermedio', 'Por sesión', 'Claudia Morales', '55 9031 8401', nil, 81, 4, 80, { drible: 79, tiro: 80, pases: 81, defensa: 82, fisico: 80, decisiones: 79 }, 'Actitud constante en transición defensiva.', 'Sin alergias']
    ]

    players_seed.each do |p|
      exec(<<~SQL)
        INSERT INTO players (id, name, initials, jersey, category, position, level, plan, active_status, medical_notes, guardian_name, guardian_phone, guardian_user_id, attendance_rate, streak, rating, skills_json, coach_note, created_at)
        VALUES (#{sql_str(p[0])}, #{sql_str(p[1])}, #{sql_str(p[2])}, #{sql_str(p[3])}, #{sql_str(p[4])}, #{sql_str(p[5])}, #{sql_str(p[6])}, #{sql_str(p[7])}, 'Activo', #{sql_str(p[16])}, #{sql_str(p[8])}, #{sql_str(p[9])}, #{sql_str(p[10])}, #{p[11]}, #{p[12]}, #{p[13]}, #{sql_str(JSON.generate(p[14]))}, #{sql_str(p[15])}, #{sql_str(now)});
      SQL
    end

    exec(<<~SQL)
      INSERT INTO sessions (id, title, category, date, date_label, time, venue, coach, drop_in_fee, status) VALUES
        ('S-101', 'Fundamentos y Tiro Exterior', 'U14', '2026-12-02', 'Hoy · Mié 2 Dic', '17:00 – 18:30', 'Cancha Deportivo Sedena Huizachal', 'Coach Nico Méndez', 180, 'Pendiente de lista'),
        ('S-102', 'Velocidad, Bote y 1v1', 'U12', '2026-12-02', 'Hoy · Mié 2 Dic', '18:30 – 20:00', 'Gimnasio Norte', 'Coach Nico Méndez', 180, 'Pendiente de lista'),
        ('S-103', 'Sistemas Ofensivos & Scrimmage', 'U16', '2026-12-03', 'Jue 3 Dic', '19:00 – 20:45', 'Cancha Deportivo Sedena Huizachal', 'Coach Nico Méndez', 200, 'Programada'),
        ('S-099', 'Defensa Colectiva y Rebote', 'U14', '2026-11-30', 'Lun 30 Nov', '17:00 – 18:30', 'Cancha Deportivo Sedena Huizachal', 'Coach Nico Méndez', 180, 'Completada');

      INSERT INTO attendance_records (session_id, player_id, status, rsvp) VALUES
        ('S-101', 'p1', 'present', 'going'),
        ('S-101', 'p3', 'late', 'going'),
        ('S-101', 'p4', 'present', 'going'),
        ('S-101', 'p9', '', 'going'),
        ('S-102', 'p2', '', 'going'),
        ('S-102', 'p6', '', 'not_going'),
        ('S-099', 'p1', 'present', 'going'),
        ('S-099', 'p3', 'present', 'going'),
        ('S-099', 'p4', 'present', 'going'),
        ('S-099', 'p9', 'excused', 'going');

      INSERT INTO payments (id, folio, player_id, concept, category, due_date, amount, paid_amount, status, method, paid_at, reminder_sent, created_at) VALUES
        ('PAY-201', 'NMG-2612-01', 'p1', 'Mensualidad Diciembre · Pro', 'U14', '2026-12-05', 1350, 0, 'Pendiente', NULL, NULL, 0, #{sql_str(now)}),
        ('PAY-202', 'NMG-2612-02', 'p2', 'Mensualidad Diciembre · Pro', 'U12', '2026-12-05', 1350, 1350, 'Pagado', 'Transferencia SPEI', '2026-12-01', 0, #{sql_str(now)}),
        ('PAY-203', 'NMG-2611-18', 'p3', 'Paquete 4 Sesiones + Copa Otoño', 'U14', '2026-11-28', 950, 450, 'Parcial', 'Efectivo', '2026-11-26', 1, #{sql_str(now)}),
        ('PAY-204', 'NMG-2611-12', 'p6', 'Mensualidad Noviembre', 'U12', '2026-11-15', 1200, 0, 'Vencido', NULL, NULL, 1, #{sql_str(now)}),
        ('PAY-205', 'NMG-2612-05', 'p4', 'Mensualidad Diciembre · Pro', 'U14', '2026-12-05', 1350, 1350, 'Pagado', 'Tarjeta', '2026-12-02', 0, #{sql_str(now)}),
        ('PAY-206', 'NMG-2612-06', 'p5', 'Inscripción Liga Estatal U16', 'U16', '2026-12-04', 650, 0, 'Pendiente', NULL, NULL, 0, #{sql_str(now)}),
        ('PAY-207', 'NMG-2612-07', 'p7', 'Mensualidad Diciembre · Pro', 'U16', '2026-12-05', 1350, 1350, 'Pagado', 'Transferencia SPEI', '2026-12-01', 0, #{sql_str(now)});
    SQL

    poll1 = JSON.generate({
      question: '¿Confirmas asistencia al scrimmage especial del sábado 09:30?',
      votesByUser: {},
      options: [
        { id: 'o1', label: 'Sí, asistiré', votes: 18 },
        { id: 'o2', label: 'Llego 15 min tarde', votes: 3 },
        { id: 'o3', label: 'No puedo este sábado', votes: 2 }
      ]
    })

    exec(<<~SQL)
      INSERT INTO posts (id, author_id, author_name, author_initials, author_role, tag, pinned, body, image_url, poll_json, created_at) VALUES
        ('POST-1', 'usr-coach-1', 'Coach Nico Méndez', 'NM', 'Maestro / Coach', 'Aviso Oficial', 1, 'Arrancamos semana de preparación rumbo a semifinales de la Copa Otoño.\n\nLlegar 15 minutos antes con hidratación y jersey morado/blanco. Hoy cerramos pase de lista digital al iniciar cada sesión.', NULL, #{sql_str(poll1)}, #{sql_str((Time.now - 2100).utc.iso8601)}),
        ('POST-2', 'usr-coach-1', 'Coach Nico Méndez', 'NM', 'Maestro / Coach', 'Partido', 0, 'Victoria 48–41 de NMG Panteras U14 frente a Titanes Sur. 12 robos colectivos en el último cuarto y gran ejecución en transición.', NULL, NULL, #{sql_str((Time.now - 72_000).utc.iso8601)}),
        ('POST-3', 'usr-parent-1', 'Laura Ramírez', 'LR', 'Padre / Tutor', 'Comunidad', 0, 'Familias: ya pueden descargar su recibo directamente desde la sección de Pagos después de reportar la transferencia SPEI.', NULL, NULL, #{sql_str((Time.now - 140_000).utc.iso8601)});

      INSERT INTO post_reactions (post_id, user_id, reaction_key) VALUES
        ('POST-1', 'usr-coach-1', 'ball'),
        ('POST-1', 'usr-parent-1', 'heart'),
        ('POST-2', 'usr-player-1', 'fire'),
        ('POST-2', 'usr-parent-1', 'clap');

      INSERT INTO post_comments (id, post_id, author_name, author_initials, author_role, body, created_at) VALUES
        ('c1', 'POST-1', 'Laura Ramírez', 'LR', 'Padre / Tutor', 'Sofía y Diego confirmados para el sábado.', #{sql_str((Time.now - 1200).utc.iso8601)}),
        ('c2', 'POST-2', 'Sofía Ramírez', 'SR', 'Alumno', 'Excelente cierre de equipo, nos vemos en la práctica.', #{sql_str((Time.now - 50_000).utc.iso8601)});

      INSERT INTO tournaments (id, name, organizer, dates, venue, status, categories_json, fee_per_player) VALUES
        ('T-1', 'Copa Otoño Metropolitana', 'Liga CDMX Juvenil', '14 Nov – 13 Dic 2026', 'Deportivo Benito Juárez', 'En curso', '["U12","U14","U16"]', 450),
        ('T-2', 'Torneo Invitacional Panteras', 'NMG Academy', '18 – 20 Dic 2026', 'Cancha Deportivo Sedena Huizachal', 'Próximo', '["U10","U12","U14","U16"]', 350);

      INSERT INTO tournament_callups (tournament_id, player_id, status) VALUES
        ('T-1', 'p1', 'Confirmado'),
        ('T-1', 'p2', 'Confirmado'),
        ('T-1', 'p3', 'Pendiente'),
        ('T-1', 'p4', 'Confirmado'),
        ('T-1', 'p5', 'Confirmado'),
        ('T-1', 'p7', 'Confirmado');

      INSERT INTO tournament_matches (id, tournament_id, category, rival, date, time, court, nmg_score, rival_score, status) VALUES
        ('M-1', 'T-1', 'U14', 'Titanes Sur', '01 Dic 2026', '18:00', 'Cancha 1', 48, 41, 'Finalizado'),
        ('M-2', 'T-1', 'U14', 'Halcones Norte', '06 Dic 2026', '11:30', 'Cancha Deportivo Sedena Huizachal', NULL, NULL, 'Semifinal'),
        ('M-3', 'T-1', 'U12', 'Leones Academy', '06 Dic 2026', '10:00', 'Cancha 2', NULL, NULL, 'Programado'),
        ('M-4', 'T-2', 'U16', 'Lobos Elite', '18 Dic 2026', '17:30', 'Cancha Deportivo Sedena Huizachal', NULL, NULL, 'Programado');
    SQL

    all_p = query('SELECT id, rating, skills_json, coach_note FROM players;')
    past_iso = (Time.now - (28 * 86_400)).utc.iso8601
    now_iso = (Time.now - 86_400).utc.iso8601
    all_p.each do |pl|
      cur_sk = safe_json_parse(pl['skills_json'], {})
      prev_sk = {}
      SKILL_KEYS.each { |k| prev_sk[k] = [45, clamp_int(cur_sk[k], 1, 100, 75) - rand(2..5)].max }
      prev_avg = (prev_sk.values.sum.to_f / SKILL_KEYS.length).round
      exec(<<~SQL, ["ev-prev-#{pl['id']}", pl['id'], prev_avg, JSON.generate(prev_sk), 'Evaluación mensual anterior.', 'Coach Nico Méndez', past_iso])
        INSERT OR IGNORE INTO player_evaluations (id, player_id, rating, skills_json, coach_note, coach_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?);
      SQL
      exec(<<~SQL, ["ev-cur-#{pl['id']}", pl['id'], pl['rating'].to_i, JSON.generate(cur_sk), pl['coach_note'].to_s, 'Coach Nico Méndez', now_iso])
        INSERT OR IGNORE INTO player_evaluations (id, player_id, rating, skills_json, coach_note, coach_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?);
      SQL
    end
  end
end

#!/usr/bin/env ruby
# frozen_string_literal: true
# encoding: UTF-8
#
# Script de limpieza de datos demo del seed inicial de NMG Academy.
# IMPORTANTE:
# - Por defecto corre en modo simulación (--dry-run) y NO borra nada.
# - Para ejecutar realmente:
#     NMG_NEW_COACH_PASSWORD='TuNuevaClaveSegura!' ruby cleanup_demo_seed.rb --apply
# - Antes de modificar cualquier fila, crea un respaldo íntegro con SQLite3::Backup.
# - Conserva intactos los registros reales fuera del seed:
#     * Usuarios: usr-fe32c5a229, usr-cfa7f8f054
#     * Jugadores: p-d4dca80d (pago PAY-93f3108e), p-d957fd16 (pago PAY-be4224a0)

require 'sqlite3'
require 'fileutils'
require 'securerandom'
require_relative 'db/database'

APPLY = ARGV.include?('--apply')

DEMO_USER_IDS = %w[usr-parent-1 usr-player-1 usr-pending-1].freeze
DEMO_PLAYER_IDS = %w[p1 p2 p3 p4 p5 p6 p7 p8 p9].freeze
DEMO_SESSION_IDS = %w[S-099 S-101 S-102 S-103].freeze
DEMO_POST_IDS = %w[POST-1 POST-2 POST-3 POST-f4655c31].freeze
DEMO_TOURNAMENT_IDS = %w[T-1 T-2].freeze
DEMO_MATCH_IDS = %w[M-1 M-2 M-3 M-4].freeze
DEMO_PAYMENT_IDS = %w[PAY-201 PAY-202 PAY-203 PAY-204 PAY-205 PAY-206 PAY-207 PAY-52b9c9e9 PAY-dca89a85 PAY-7e1e9835 PAY-5cae97f2].freeze

PRESERVED_REAL_USER_IDS = %w[usr-fe32c5a229 usr-cfa7f8f054].freeze
PRESERVED_REAL_PLAYER_IDS = %w[p-d4dca80d p-d957fd16].freeze

db = NmgDatabase.new
puts "Base activa: #{db.db_file_path}"
puts "Modo: #{APPLY ? 'EJECUCIÓN REAL (--apply)' : 'SIMULACIÓN (--dry-run, sin cambios)'}"
puts '-' * 72

real_users = db.query("SELECT id, role FROM users WHERE id NOT IN ('usr-coach-1', 'usr-parent-1', 'usr-player-1', 'usr-pending-1');")
real_players = db.query("SELECT id, category FROM players WHERE id NOT IN ('p1','p2','p3','p4','p5','p6','p7','p8','p9');")

puts 'REGISTROS CONSERVADOS (NO SE BORRAN):'
puts '  Coach titular (se conserva cuenta y se rota su clave inicial): usr-coach-1'
real_users.each { |u| puts "  Usuario real: #{u['id']} (#{u['role']})" }
real_players.each { |p| puts "  Jugador real: #{p['id']} (#{p['category']})" }
puts '-' * 72

demo_users = db.query("SELECT id, name, email, role FROM users WHERE id IN (#{DEMO_USER_IDS.map { '?' }.join(',')});", DEMO_USER_IDS)
demo_players = db.query("SELECT id, name, category FROM players WHERE id IN (#{DEMO_PLAYER_IDS.map { '?' }.join(',')});", DEMO_PLAYER_IDS)
demo_sessions = db.query("SELECT id, title, date FROM sessions WHERE id IN (#{DEMO_SESSION_IDS.map { '?' }.join(',')});", DEMO_SESSION_IDS)
demo_posts = db.query("SELECT id, author_name, tag FROM posts WHERE id IN (#{DEMO_POST_IDS.map { '?' }.join(',')});", DEMO_POST_IDS)
demo_tours = db.query("SELECT id, name FROM tournaments WHERE id IN (#{DEMO_TOURNAMENT_IDS.map { '?' }.join(',')});", DEMO_TOURNAMENT_IDS)
demo_pays = db.query(
  "SELECT id, folio, player_id, concept FROM payments WHERE id IN (#{DEMO_PAYMENT_IDS.map { '?' }.join(',')}) OR player_id IN (#{DEMO_PLAYER_IDS.map { '?' }.join(',')});",
  DEMO_PAYMENT_IDS + DEMO_PLAYER_IDS
)

puts 'REGISTROS DEMO QUE SE ELIMINARÍAN:'
puts "  Usuarios demo (#{demo_users.length}): #{demo_users.map { |x| x['id'] }.join(', ')}"
puts "  Jugadores seed (#{demo_players.length}): #{demo_players.map { |x| "#{x['id']}:#{x['name']}" }.join(', ')}"
puts "  Sesiones seed (#{demo_sessions.length}): #{demo_sessions.map { |x| "#{x['id']}:#{x['title']}" }.join(', ')}"
puts "  Pagos demo (#{demo_pays.length}): #{demo_pays.map { |x| "#{x['id']}(#{x['player_id']})" }.join(', ')}"
puts "  Posts seed (#{demo_posts.length}): #{demo_posts.map { |x| "#{x['id']}:#{x['author_name']}" }.join(', ')}"
puts "  Torneos seed (#{demo_tours.length}): #{demo_tours.map { |x| "#{x['id']}:#{x['name']}" }.join(', ')}"

unless APPLY
  puts '-' * 72
  puts 'Simulación terminada sin tocar la base. Revisa la lista anterior y ejecuta con --apply cuando confirmes.'
  db.close
  exit 0
end

backup_file = File.join(db.backups_dir_path, "pre-cleanup-demo-#{Time.now.strftime('%Y%m%d-%H%M%S')}.sqlite")
db.backup_database_to(backup_file)
puts "Respaldo previo creado con SQLite3::Backup en: #{backup_file}"

new_coach_pw = ENV['NMG_NEW_COACH_PASSWORD'].to_s
generated = false
if new_coach_pw.length < 8
  new_coach_pw = SecureRandom.hex(8)
  generated = true
end

db.with_transaction do
  # 1. Rotar clave por defecto NMG2026! de usr-coach-1 e invalidar tokens previos
  db.admin_reset_user_password('usr-coach-1', new_coach_pw)

  # 2. Eliminar posts demo y reacciones/comentarios asociados
  DEMO_POST_IDS.each do |pid|
    db.exec('DELETE FROM post_comments WHERE post_id = ?;', [pid])
    db.exec('DELETE FROM post_reactions WHERE post_id = ?;', [pid])
    db.exec('DELETE FROM posts WHERE id = ?;', [pid])
  end

  # 3. Eliminar torneos y partidos demo
  DEMO_MATCH_IDS.each { |mid| db.exec('DELETE FROM tournament_matches WHERE id = ?;', [mid]) }
  DEMO_TOURNAMENT_IDS.each do |tid|
    db.exec('DELETE FROM tournament_matches WHERE tournament_id = ?;', [tid])
    db.exec('DELETE FROM tournament_callups WHERE tournament_id = ?;', [tid])
    db.exec('DELETE FROM tournaments WHERE id = ?;', [tid])
  end

  # 4. Eliminar sesiones demo
  DEMO_SESSION_IDS.each { |sid| db.delete_session(sid) }

  # 5. Eliminar pagos demo explícitos y jugadores p1..p9 (con sus evaluaciones/pagos/asistencias)
  DEMO_PAYMENT_IDS.each { |pay_id| db.exec('DELETE FROM payments WHERE id = ?;', [pay_id]) }
  DEMO_PLAYER_IDS.each { |pid| db.delete_player(pid) }

  # 6. Eliminar usuarios demo y sus tokens
  DEMO_USER_IDS.each do |uid|
    db.exec('DELETE FROM auth_tokens WHERE user_id = ?;', [uid])
    db.exec('UPDATE players SET guardian_user_id = NULL WHERE guardian_user_id = ?;', [uid])
    db.exec('DELETE FROM users WHERE id = ?;', [uid])
  end

  # 7. Recalcular asistencia de jugadores reales tras limpiar sesiones seed
  PRESERVED_REAL_PLAYER_IDS.each { |pid| db.recalculate_player_attendance!(pid) }
end

puts 'Limpieza de datos demo completada exitosamente.'
if generated
  puts "[IMPORTANTE] Nueva contraseña generada para usr-coach-1 (guárdala ahora): #{new_coach_pw}"
else
  puts 'Contraseña de usr-coach-1 actualizada desde NMG_NEW_COACH_PASSWORD.'
end
db.close

# encoding: UTF-8
require 'openssl'
require 'base64'
require 'json'
require 'net/http'
require 'uri'
require 'securerandom'

module NmgWebPush
  module_function

  def b64u_encode(bytes)
    Base64.urlsafe_encode64(bytes, padding: false)
  end

  def b64u_decode(str)
    s = str.to_s.tr('-_', '+/')
    s += '=' * ((4 - s.length % 4) % 4)
    Base64.decode64(s)
  end

  def generate_vapid_keys
    ec = OpenSSL::PKey::EC.generate('prime256v1')
    pub_bytes = ec.public_key.to_bn.to_s(2)
    {
      public_key: b64u_encode(pub_bytes),
      private_pem: ec.to_pem
    }
  end

  # HKDF-SHA256 (RFC 5869)
  def hkdf(salt, ikm, info, length)
    prk = OpenSSL::HMAC.digest('SHA256', salt, ikm)
    t = ''.b
    okm = ''.b
    counter = 1
    while okm.bytesize < length
      t = OpenSSL::HMAC.digest('SHA256', prk, t + info + counter.chr)
      okm << t
      counter += 1
    end
    okm.byteslice(0, length)
  end

  # Encrypts payload per RFC 8291 (aes128gcm)
  def encrypt_payload(message, p256dh_b64, auth_b64)
    ua_pub_bytes = b64u_decode(p256dh_b64)
    auth_secret = b64u_decode(auth_b64)

    group = OpenSSL::PKey::EC::Group.new('prime256v1')
    ua_pub_bn = OpenSSL::BN.new(ua_pub_bytes, 2)
    ua_pub_point = OpenSSL::PKey::EC::Point.new(group, ua_pub_bn)

    as_key = OpenSSL::PKey::EC.generate('prime256v1')
    as_pub_bytes = as_key.public_key.to_bn.to_s(2)
    shared_secret = as_key.dh_compute_key(ua_pub_point)

    key_info = "WebPush: info\x00".b + ua_pub_bytes + as_pub_bytes
    ikm = hkdf(auth_secret, shared_secret, key_info, 32)

    salt = SecureRandom.random_bytes(16)
    cek = hkdf(salt, ikm, "Content-Encoding: aes128gcm\x00".b, 16)
    nonce = hkdf(salt, ikm, "Content-Encoding: nonce\x00".b, 12)

    plaintext = message.to_s.b + "\x02".b
    ciphertext, tag = aes_128_gcm_encrypt(cek, nonce, plaintext)

    rs = [4096].pack('N')
    idlen = [as_pub_bytes.bytesize].pack('C')
    salt + rs + idlen + as_pub_bytes + ciphertext + tag
  end

  def aes_128_gcm_encrypt(key, iv, plaintext)
    cipher = OpenSSL::Cipher.new('aes-128-gcm')
    cipher.encrypt
    cipher.key = key
    cipher.iv = iv
    cipher.auth_data = ''.b
    ciphertext = cipher.update(plaintext) + cipher.final
    [ciphertext, cipher.auth_tag]
  rescue OpenSSL::Cipher::CipherError
    # Fallback for macOS LibreSSL 3.3.6 where Ruby 2.6 aes-128-gcm auth_data raises
    ecb = OpenSSL::Cipher.new('aes-128-ecb')
    ecb.encrypt
    ecb.padding = 0
    ecb.key = key
    h_bytes = ecb.update("\x00".b * 16)
    j0 = iv + "\x00\x00\x00\x01".b
    ctr_iv = iv + "\x00\x00\x00\x02".b

    ctr = OpenSSL::Cipher.new('aes-128-ctr')
    ctr.encrypt
    ctr.key = key
    ctr.iv = ctr_iv
    ciphertext = ctr.update(plaintext) + ctr.final

    s_block = ghash(h_bytes, ciphertext)
    ecb2 = OpenSSL::Cipher.new('aes-128-ecb')
    ecb2.encrypt
    ecb2.padding = 0
    ecb2.key = key
    ek_j0 = ecb2.update(j0)
    tag = xor_bytes(s_block, ek_j0)
    [ciphertext, tag]
  end

  def xor_bytes(a, b)
    a.bytes.zip(b.bytes).map { |x, y| x ^ y }.pack('C*')
  end

  def gf128_mul(x_int, y_int)
    z = 0
    v = y_int
    r = 0xe1000000000000000000000000000000
    127.downto(0) do |i|
      z ^= v if ((x_int >> i) & 1) == 1
      lsb = v & 1
      v >>= 1
      v ^= r if lsb == 1
    end
    z
  end

  def bytes_to_u128(bytes)
    hi, lo = bytes.unpack('Q>Q>')
    (hi << 64) | lo
  end

  def u128_to_bytes(val)
    [(val >> 64) & 0xffffffffffffffff, val & 0xffffffffffffffff].pack('Q>Q>')
  end

  def ghash(h_bytes, ciphertext)
    h_int = bytes_to_u128(h_bytes)
    y = 0
    pad_len = (16 - (ciphertext.bytesize % 16)) % 16
    padded = ciphertext + ("\x00".b * pad_len) + [0, ciphertext.bytesize * 8].pack('Q>Q>')
    (0...padded.bytesize).step(16) do |off|
      blk = bytes_to_u128(padded.byteslice(off, 16))
      y = gf128_mul(y ^ blk, h_int)
    end
    u128_to_bytes(y)
  end

  def der_to_raw_ecdsa(der_sig)
    seq = OpenSSL::ASN1.decode(der_sig).value
    r = seq[0].value.to_s(2).rjust(32, "\x00".b)[-32, 32]
    s = seq[1].value.to_s(2).rjust(32, "\x00".b)[-32, 32]
    r + s
  end

  def build_vapid_header(endpoint, vapid_public_b64, vapid_private_pem, subject)
    uri = URI.parse(endpoint)
    aud = "#{uri.scheme}://#{uri.host}#{[80, 443].include?(uri.port) ? '' : ":#{uri.port}"}"
    header = b64u_encode({ typ: 'JWT', alg: 'ES256' }.to_json)
    claims = b64u_encode({
      aud: aud,
      exp: Time.now.to_i + 12 * 3600,
      sub: subject
    }.to_json)
    signing_input = "#{header}.#{claims}"
    ec = OpenSSL::PKey.read(vapid_private_pem)
    der_sig = ec.sign('SHA256', signing_input)
    raw_sig = der_to_raw_ecdsa(der_sig)
    jwt = "#{signing_input}.#{b64u_encode(raw_sig)}"
    "vapid t=#{jwt}, k=#{vapid_public_b64}"
  end

  def send_notification(sub, payload, vapid_public_b64, vapid_private_pem, subject: 'mailto:hola@nmgacademy.mx')
    endpoint = sub['endpoint'].to_s
    return :error if endpoint.empty?

    body = encrypt_payload(payload.to_json, sub['p256dh'], sub['auth'])
    auth_header = build_vapid_header(endpoint, vapid_public_b64, vapid_private_pem, subject)

    uri = URI.parse(endpoint)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = (uri.scheme == 'https')
    http.open_timeout = 5
    http.read_timeout = 8

    req = Net::HTTP::Post.new(uri.request_uri)
    req['Authorization'] = auth_header
    req['TTL'] = '86400'
    req['Content-Encoding'] = 'aes128gcm'
    req['Content-Type'] = 'application/octet-stream'
    req['Content-Length'] = body.bytesize.to_s
    req.body = body

    res = http.request(req)
    code = res.code.to_i
    return :ok if code >= 200 && code < 300
    return :gone if code == 404 || code == 410

    :error
  rescue StandardError
    :error
  end
end

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const ACTIVATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ACTIVATION_DOMAIN = 'zpa.activation.v1'
const CREDENTIAL_DOMAIN = 'zpa.credential.v1'
const MIN_KEY_BYTES = 32

export function normalizeActivationCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-9]/g, '')
}

function hmacKey(): Buffer {
  const raw = process.env.ZPA_HMAC_SECRET?.trim()
  if (!raw) {
    throw new Error('ZPA_HMAC_SECRET ausente ou inválida')
  }
  const key = /^[0-9a-fA-F]+$/.test(raw) && raw.length % 2 === 0
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64')
  if (key.length < MIN_KEY_BYTES) {
    throw new Error('ZPA_HMAC_SECRET ausente ou inválida')
  }
  return key
}

function mac(domain: string, material: string): Buffer {
  return createHmac('sha256', hmacKey()).update(domain).update('\0').update(material).digest()
}

export function hashActivationCode(code: string): string {
  const normalized = normalizeActivationCode(code)
  if (normalized.length < 26) {
    throw new Error('código de ativação inválido')
  }
  return mac(ACTIVATION_DOMAIN, normalized).toString('hex')
}

export function hashCredentialSecret(secret: string): string {
  if (!secret) throw new Error('segredo ausente')
  return mac(CREDENTIAL_DOMAIN, secret).toString('hex')
}

export function generateActivationCode(): string {
  const size = 26
  const bytes = randomBytes(size)
  let body = ''
  for (let i = 0; i < size; i++) {
    body += ACTIVATION_ALPHABET[bytes[i] % ACTIVATION_ALPHABET.length]
  }
  return body.match(/.{1,4}/g)!.join('-')
}

export function generateCredentialSecret(): string {
  return randomBytes(32).toString('base64url')
}

export function equalHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  if (left.length === 0 || left.length !== right.length) {
    timingSafeEqual(left.length ? left : Buffer.alloc(32), left.length ? left : Buffer.alloc(32))
    return false
  }
  return timingSafeEqual(left, right)
}

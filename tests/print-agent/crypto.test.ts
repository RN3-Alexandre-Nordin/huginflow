import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import {
  equalHex,
  generateActivationCode,
  generateCredentialSecret,
  hashActivationCode,
  hashCredentialSecret,
  normalizeActivationCode,
} from '../../src/lib/print-agent/crypto.ts'

describe('zpa crypto', () => {
  const previous = process.env.ZPA_HMAC_SECRET

  before(() => {
    process.env.ZPA_HMAC_SECRET = randomBytes(32).toString('base64')
  })

  after(() => {
    if (previous === undefined) delete process.env.ZPA_HMAC_SECRET
    else process.env.ZPA_HMAC_SECRET = previous
  })

  it('gera código de 26 símbolos e segredo de 32 bytes', () => {
    const code = generateActivationCode()
    assert.equal(normalizeActivationCode(code).length, 26)
    assert.equal(Buffer.from(generateCredentialSecret(), 'base64url').length, 32)
    assert.notEqual(hashActivationCode(code), hashCredentialSecret(code))
  })

  it('normaliza e valida o mesmo código', () => {
    const code = generateActivationCode()
    const hash = hashActivationCode(code.toLowerCase())
    assert.equal(hash, hashActivationCode(normalizeActivationCode(code)))
    assert.equal(equalHex(hash, hash), true)
    assert.equal(equalHex(hash, hashCredentialSecret(generateCredentialSecret())), false)
  })

  it('falha com chave ausente ou curta', () => {
    delete process.env.ZPA_HMAC_SECRET
    assert.throws(() => hashCredentialSecret('x'), /ZPA_HMAC_SECRET/)
    process.env.ZPA_HMAC_SECRET = Buffer.from('curta').toString('base64')
    assert.throws(() => hashActivationCode(generateActivationCode()), /ZPA_HMAC_SECRET/)
    process.env.ZPA_HMAC_SECRET = randomBytes(32).toString('base64')
  })
})

/** @jest-environment node */
import { signSession, verifySession } from '../sessionToken'

test('sessão assinada: confere, recusa adulterada e vencida', async () => {
  const token = await signSession({ id: 'u1', role: 'admin' })
  expect(await verifySession(token)).toMatchObject({ id: 'u1', role: 'admin' })

  const [payload, sig] = token.split('.')
  const forged = Buffer.from(JSON.stringify({ id: 'u1', role: 'dev', exp: 9999999999 })).toString('base64url')
  expect(await verifySession(`${forged}.${sig}`)).toBeNull()
  expect(await verifySession(`${payload}.${sig.slice(0, -2)}xx`)).toBeNull()
  expect(await verifySession(undefined)).toBeNull()

  const realNow = Date.now
  Date.now = () => realNow() + 13 * 60 * 60 * 1000
  try {
    expect(await verifySession(token)).toBeNull()
  } finally {
    Date.now = realNow
  }
})

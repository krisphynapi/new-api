import { describe, expect, test } from 'vitest'

import { parsePaymentMethods } from './use-topup-info'

describe('parsePaymentMethods', () => {
  test('保留 provider 账号绑定', () => {
    const methods = parsePaymentMethods(
      [
        { name: '微信主用', type: 'wxpay', provider: 'p1', min_topup: '5' },
        { name: '微信备用', type: 'wxpay', provider: 'p2', min_topup: '5' },
        { name: '支付宝', type: 'alipay' },
      ],
      1
    )

    expect(methods).toHaveLength(3)
    expect(methods[0].provider).toBe('p1')
    expect(methods[1].provider).toBe('p2')
    expect(methods[2].provider).toBeUndefined()
  })

  test('忽略非法 provider 值', () => {
    const methods = parsePaymentMethods(
      [{ name: '微信', type: 'wxpay', provider: 123 }],
      1
    )
    expect(methods[0].provider).toBeUndefined()
  })
})

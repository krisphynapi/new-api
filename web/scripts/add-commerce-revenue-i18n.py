#!/usr/bin/env python3
"""spec348 商品与支付「收入」卡：页面级时间范围的 i18n key，按行最小插入。"""
import io
import json
import os

BASE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    'src', 'i18n', 'locales',
)

KEYS = [
    '{{count}} paid orders',
    'Applies to revenue, composition and profit.',
]

T = {
    'en': {
        '{{count}} paid orders': '{{count}} paid orders',
        'Applies to revenue, composition and profit.':
            'Applies to revenue, composition and profit.',
    },
    'zh': {
        '{{count}} paid orders': '{{count}} 笔已支付订单',
        'Applies to revenue, composition and profit.':
            '收入、收入构成与利润核算均采用此区间。',
    },
    'zh-TW': {
        '{{count}} paid orders': '{{count}} 筆已支付訂單',
        'Applies to revenue, composition and profit.':
            '收入、收入構成與利潤核算均採用此區間。',
    },
    'fr': {
        '{{count}} paid orders': '{{count}} commandes payées',
        'Applies to revenue, composition and profit.':
            "S'applique aux revenus, à la composition et au calcul du bénéfice.",
    },
    'ja': {
        '{{count}} paid orders': '{{count}} 件の支払い済み注文',
        'Applies to revenue, composition and profit.':
            '収益・構成・利益計算に適用されます。',
    },
    'ru': {
        '{{count}} paid orders': '{{count}} оплаченных заказов',
        'Applies to revenue, composition and profit.':
            'Применяется к выручке, структуре и расчёту прибыли.',
    },
    'vi': {
        '{{count}} paid orders': '{{count}} đơn đã thanh toán',
        'Applies to revenue, composition and profit.':
            'Áp dụng cho doanh thu, cơ cấu và tính lợi nhuận.',
    },
}


def main():
    for locale, table in T.items():
        path = os.path.join(BASE, locale + '.json')
        raw = io.open(path, encoding='utf-8').read()
        data = json.loads(raw)['translation']
        missing = [k for k in KEYS if k not in data]
        if not missing:
            print(locale, 'skip')
            continue
        marker = '\n  }\n}'
        idx = raw.rfind(marker)
        if idx < 0:
            raise RuntimeError('cannot locate translation end in ' + path)
        head = raw[:idx].rstrip()
        if not head.endswith(','):
            head += ','
        lines = ['    ' + json.dumps(k, ensure_ascii=False) + ': ' +
                 json.dumps(table[k], ensure_ascii=False) for k in missing]
        new_raw = head + '\n' + ',\n'.join(lines) + '\n  }\n}\n'
        json.loads(new_raw)
        io.open(path, 'w', encoding='utf-8').write(new_raw)
        print(locale, 'added', len(missing))


if __name__ == '__main__':
    main()

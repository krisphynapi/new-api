#!/usr/bin/env python3
"""spec348 商品与支付利润核算「未配置成本倍率」分类的 i18n key，按行最小插入。"""
import io
import json
import os

BASE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    'src', 'i18n', 'locales',
)

KEYS = [
    '{{count}} channel(s) without cost ratio',
    'Counted as 0 cost:',
    'Leave empty for not configured: profit counts it as 0 cost and lists the '
    'channel for you to fix. 0 (or the Free button) means the upstream is free.',
]

T = {
    'en': {
        '{{count}} channel(s) without cost ratio':
            '{{count}} channel(s) without cost ratio',
        'Counted as 0 cost:': 'Counted as 0 cost:',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            'Leave empty for not configured: profit counts it as 0 cost and '
            'lists the channel for you to fix. 0 (or the Free button) means '
            'the upstream is free.',
    },
    'zh': {
        '{{count}} channel(s) without cost ratio': '{{count}} 个渠道未配置成本倍率',
        'Counted as 0 cost:': '按 0 成本计入：',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            '留空表示未配置：利润核算按 0 成本计入，并在未配置分类里提示你去补填。'
            '填 0（或点「免费」）表示上游免费。',
    },
    'zh-TW': {
        '{{count}} channel(s) without cost ratio': '{{count}} 個渠道未配置成本倍率',
        'Counted as 0 cost:': '按 0 成本計入：',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            '留空表示未配置：利潤核算按 0 成本計入，並在未配置分類裡提示你去補填。'
            '填 0（或點「免費」）表示上游免費。',
    },
    'fr': {
        '{{count}} channel(s) without cost ratio':
            '{{count}} canal(aux) sans ratio de coût',
        'Counted as 0 cost:': 'Compté à 0 de coût :',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            'Laisser vide = non configuré : le calcul du bénéfice le compte à 0 '
            'de coût et liste le canal à corriger. 0 (ou le bouton Gratuit) '
            'signifie que l’amont est gratuit.',
    },
    'ja': {
        '{{count}} channel(s) without cost ratio':
            'コスト倍率が未設定のチャネル {{count}} 件',
        'Counted as 0 cost:': 'コスト 0 として計上：',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            '空欄は未設定を意味します。利益計算ではコスト 0 として計上され、'
            '設定が必要なチャネルとして一覧表示されます。0（または「無料」ボタン）'
            'は上流が無料であることを意味します。',
    },
    'ru': {
        '{{count}} channel(s) without cost ratio':
            'Каналов без коэффициента затрат: {{count}}',
        'Counted as 0 cost:': 'Учтено с нулевой затратой:',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            'Пустое поле — не настроено: в расчёте прибыли затрата считается '
            'нулевой, а канал попадает в список на настройку. 0 (или кнопка '
            '«Бесплатно») означает, что апстрим бесплатный.',
    },
    'vi': {
        '{{count}} channel(s) without cost ratio':
            '{{count}} kênh chưa cấu hình tỷ lệ chi phí',
        'Counted as 0 cost:': 'Tính như chi phí 0:',
        'Leave empty for not configured: profit counts it as 0 cost and lists '
        'the channel for you to fix. 0 (or the Free button) means the upstream '
        'is free.':
            'Để trống nghĩa là chưa cấu hình: phần tính lợi nhuận sẽ tính chi '
            'phí bằng 0 và liệt kê kênh để bạn bổ sung. Nhập 0 (hoặc bấm nút '
            'Miễn phí) nghĩa là thượng nguồn miễn phí.',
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

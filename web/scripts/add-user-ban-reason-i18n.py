#!/usr/bin/env python3
"""用户列表「封禁原因」列的 i18n 文案。按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Ban reason',
    'Ban details',
    'Banned at',
    'Triggered by',
    'No restrictions',
    'No risk events linked to this account.',
    'Handle note',
]

T = {
    'en': {k: k for k in KEYS},
    'zh': {
        'Ban reason': '封禁原因',
        'Ban details': '封禁详情',
        'Banned at': '封禁时间',
        'Triggered by': '触发原因',
        'No restrictions': '无限制',
        'No risk events linked to this account.': '该账号没有关联的风控事件。',
        'Handle note': '处置备注',
    },
    'zh-TW': {
        'Ban reason': '封鎖原因',
        'Ban details': '封鎖詳情',
        'Banned at': '封鎖時間',
        'Triggered by': '觸發原因',
        'No restrictions': '無限制',
        'No risk events linked to this account.': '該帳號沒有關聯的風控事件。',
        'Handle note': '處置備註',
    },
    'ru': {
        'Ban reason': 'Причина блокировки',
        'Ban details': 'Детали блокировки',
        'Banned at': 'Заблокирован',
        'Triggered by': 'Сработало правило',
        'No restrictions': 'Без ограничений',
        'No risk events linked to this account.': 'С этим аккаунтом не связано событий риска.',
        'Handle note': 'Комментарий обработки',
    },
    'ja': {
        'Ban reason': 'ブロック理由',
        'Ban details': 'ブロック詳細',
        'Banned at': 'ブロック日時',
        'Triggered by': '発生原因',
        'No restrictions': '制限なし',
        'No risk events linked to this account.': 'このアカウントに関連するリスクイベントはありません。',
        'Handle note': '対応メモ',
    },
    'fr': {
        'Ban reason': 'Motif du bannissement',
        'Ban details': 'Détails du bannissement',
        'Banned at': 'Banni le',
        'Triggered by': 'Déclenché par',
        'No restrictions': 'Aucune restriction',
        'No risk events linked to this account.': "Aucun événement de risque n'est lié à ce compte.",
        'Handle note': 'Note de traitement',
    },
    'vi': {
        'Ban reason': 'Lý do khóa',
        'Ban details': 'Chi tiết khóa',
        'Banned at': 'Thời điểm khóa',
        'Triggered by': 'Nguyên nhân kích hoạt',
        'No restrictions': 'Không bị hạn chế',
        'No risk events linked to this account.': 'Không có sự kiện rủi ro nào liên kết với tài khoản này.',
        'Handle note': 'Ghi chú xử lý',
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

#!/usr/bin/env python3
"""spec343 野生猴子：去掉独立空间密码后，清理随之失效的 i18n key。

按行最小删除 —— 只摘掉目标 key 对应的整行，其余行原样保留，
避免 json.dump 重排整个文件。
"""
import io
import json
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

# 空间独立密码/解锁流程下线后失效的文案。
REMOVE = [
    'Create your Wild Monkey space',
    'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.',
    'Space password',
    'At least 8 characters',
    'Create space',
    'Wild Monkey space created',
    'Failed to create space',
    'Unlock your Wild Monkey space',
    'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.',
    'Account password',
    'Your account password',
    'Unlock space',
    'Wild Monkey space unlocked',
    'Failed to unlock space',
]


def main():
    for locale in ('en', 'zh', 'zh-TW', 'ru', 'ja', 'fr', 'vi'):
        path = os.path.join(BASE, locale + '.json')
        lines = io.open(path, encoding='utf-8').read().split('\n')
        kept = []
        removed = 0
        for line in lines:
            stripped = line.strip()
            drop = False
            for key in REMOVE:
                # 一行一个 key，形式为  "key": "value",
                if stripped.startswith(json.dumps(key, ensure_ascii=False) + ':'):
                    drop = True
                    break
            if drop:
                removed += 1
                continue
            kept.append(line)
        new_raw = '\n'.join(kept)
        # 删完之后可能留下尾随逗号，修正一次
        new_raw = new_raw.replace(',\n  }\n}', '\n  }\n}')
        json.loads(new_raw)
        io.open(path, 'w', encoding='utf-8').write(new_raw)
        print(locale, 'removed', removed)


if __name__ == '__main__':
    main()

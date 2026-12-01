#!/usr/bin/env python3
"""野生猴子「注入词」功能的 i18n 文案。按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Inject prompt',
    'Prompt text',
    '{{count}} paragraph(s)',
    'Leave a blank line between paragraphs — each paragraph becomes its own system message.',
    'Edit channel',
    'Adjust how the platform prompt is handled and what gets injected.',
    'Channel updated',
]

T = {
    'en': {k: k for k in KEYS},
    'zh': {
        'Inject prompt': '注入词',
        'Prompt text': '提示词内容',
        '{{count}} paragraph(s)': '{{count}} 段',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            '段落之间空一行 —— 每一段会变成一条独立的 system 消息。',
        'Edit channel': '编辑渠道',
        'Adjust how the platform prompt is handled and what gets injected.':
            '调整平台提示词的处理方式，以及要注入什么内容。',
        'Channel updated': '渠道已更新',
    },
    'zh-TW': {
        'Inject prompt': '注入詞',
        'Prompt text': '提示詞內容',
        '{{count}} paragraph(s)': '{{count}} 段',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            '段落之間空一行 —— 每一段會變成一條獨立的 system 訊息。',
        'Edit channel': '編輯渠道',
        'Adjust how the platform prompt is handled and what gets injected.':
            '調整平台提示詞的處理方式，以及要注入什麼內容。',
        'Channel updated': '渠道已更新',
    },
    'ru': {
        'Inject prompt': 'Вставляемый промпт',
        'Prompt text': 'Текст промпта',
        '{{count}} paragraph(s)': 'Абзацев: {{count}}',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            'Оставляйте пустую строку между абзацами — каждый станет отдельным system-сообщением.',
        'Edit channel': 'Изменить канал',
        'Adjust how the platform prompt is handled and what gets injected.':
            'Настройте обработку системного промпта и то, что добавляется.',
        'Channel updated': 'Канал обновлён',
    },
    'ja': {
        'Inject prompt': '注入プロンプト',
        'Prompt text': 'プロンプト本文',
        '{{count}} paragraph(s)': '{{count}} 段落',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            '段落の間は空行で区切ってください — 各段落が独立した system メッセージになります。',
        'Edit channel': 'チャネルを編集',
        'Adjust how the platform prompt is handled and what gets injected.':
            'プラットフォームのプロンプトの扱いと、注入する内容を設定します。',
        'Channel updated': 'チャネルを更新しました',
    },
    'fr': {
        'Inject prompt': 'Prompt à injecter',
        'Prompt text': 'Texte du prompt',
        '{{count}} paragraph(s)': '{{count}} paragraphe(s)',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            'Laissez une ligne vide entre les paragraphes — chacun devient un message system distinct.',
        'Edit channel': 'Modifier le canal',
        'Adjust how the platform prompt is handled and what gets injected.':
            'Ajustez le traitement du prompt de la plateforme et ce qui est injecté.',
        'Channel updated': 'Canal mis à jour',
    },
    'vi': {
        'Inject prompt': 'Prompt chèn',
        'Prompt text': 'Nội dung prompt',
        '{{count}} paragraph(s)': '{{count}} đoạn',
        'Leave a blank line between paragraphs — each paragraph becomes its own system message.':
            'Để trống một dòng giữa các đoạn — mỗi đoạn sẽ thành một system message riêng.',
        'Edit channel': 'Sửa kênh',
        'Adjust how the platform prompt is handled and what gets injected.':
            'Điều chỉnh cách xử lý prompt của nền tảng và nội dung được chèn.',
        'Channel updated': 'Đã cập nhật kênh',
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

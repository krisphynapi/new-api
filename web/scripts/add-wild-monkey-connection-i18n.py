#!/usr/bin/env python3
"""spec341 野生猴子：空间改用账号密码 + 连接信息输出。按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Unlock your Wild Monkey space',
    'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.',
    'Account password', 'Your account password', 'Unlock space',
    'Wild Monkey space unlocked', 'Failed to unlock space',
    'Connection details',
    'Add a channel first — then your base URL and key appear here.',
    'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.',
    'Base URL', 'Copy base URL',
    'Copy access key', 'Show cURL example', 'Copy cURL example',
]

T = {
    'en': {k: k for k in KEYS},
    'zh': {
        'Unlock your Wild Monkey space': '解锁你的野生猴子空间',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            '野生猴子使用你的账号密码，不需要额外记第二份密码。确认一次即可查看你的渠道和密钥。',
        'Account password': '账号密码',
        'Your account password': '你的账号密码',
        'Unlock space': '解锁空间',
        'Wild Monkey space unlocked': '空间已解锁',
        'Failed to unlock space': '解锁空间失败',
        'Connection details': '连接信息',
        'Add a channel first — then your base URL and key appear here.':
            '先添加一个渠道，你的接入地址和密钥就会出现在这里。',
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            '把任意兼容 OpenAI 协议的客户端指向这个接入地址，并使用下面的密钥。复制它，然后粘贴到你的客户端里。',
        'Base URL': '接入地址',
        'Copy base URL': '复制接入地址',
        'Copy access key': '复制调用密钥',
        'Show cURL example': '查看 cURL 示例',
        'Copy cURL example': '复制 cURL 示例',
    },
    'zh-TW': {
        'Unlock your Wild Monkey space': '解鎖你的野生猴子空間',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            '野生猴子使用你的帳號密碼，不需要額外記第二份密碼。確認一次即可檢視你的渠道和密鑰。',
        'Account password': '帳號密碼',
        'Your account password': '你的帳號密碼',
        'Unlock space': '解鎖空間',
        'Wild Monkey space unlocked': '空間已解鎖',
        'Failed to unlock space': '解鎖空間失敗',
        'Connection details': '連線資訊',
        'Add a channel first — then your base URL and key appear here.':
            '先新增一個渠道，你的接入網址和密鑰就會出現在這裡。',
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            '把任何相容 OpenAI 協定的客戶端指向這個接入網址，並使用下方的密鑰。複製它，然後貼到你的客戶端裡。',
        'Base URL': '接入網址',
        'Copy base URL': '複製接入網址',
        'Copy access key': '複製呼叫密鑰',
        'Show cURL example': '檢視 cURL 範例',
        'Copy cURL example': '複製 cURL 範例',
    },
    'ru': {
        'Unlock your Wild Monkey space': 'Разблокируйте своё пространство Wild Monkey',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            'Wild Monkey использует пароль вашей учётной записи — второй пароль запоминать не нужно. Подтвердите его один раз, чтобы увидеть свои каналы и ключи.',
        'Account password': 'Пароль учётной записи',
        'Your account password': 'Пароль вашей учётной записи',
        'Unlock space': 'Разблокировать пространство',
        'Wild Monkey space unlocked': 'Пространство разблокировано',
        'Failed to unlock space': 'Не удалось разблокировать пространство',
        'Connection details': 'Параметры подключения',
        'Add a channel first — then your base URL and key appear here.':
            'Сначала добавьте канал — тогда здесь появятся ваш base URL и ключ.',
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            'Направьте любой совместимый с OpenAI клиент на этот base URL и используйте ключ ниже. Скопируйте его и вставьте в клиент.',
        'Base URL': 'Base URL',
        'Copy base URL': 'Копировать base URL',
        'Copy access key': 'Копировать ключ доступа',
        'Show cURL example': 'Показать пример cURL',
        'Copy cURL example': 'Копировать пример cURL',
    },
    'ja': {
        'Unlock your Wild Monkey space': 'Wild Monkey スペースのロック解除',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            'Wild Monkey はアカウントのパスワードを使います。2 番目のパスワードを覚える必要はありません。 Channels とキーを表示するため、一度だけ確認してください。',
        'Account password': 'アカウントのパスワード',
        'Your account password': 'アカウントのパスワード',
        'Unlock space': 'スペースのロック解除',
        'Wild Monkey space unlocked': 'スペースのロックを解除しました',
        'Failed to unlock space': 'スペースのロック解除に失敗しました',
        'Connection details': '接続情報',
        'Add a channel first — then your base URL and key appear here.':
            'まずチャンネルを追加すると、base URL とキーがここに表示されます。',
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            'OpenAI 互換のクライアントをこの base URL に向けて、下のキーを使ってください。コピーしてクライアントに貼り付けます。',
        'Base URL': 'ベース URL',
        'Copy base URL': 'ベース URL をコピー',
        'Copy access key': 'アクセスキーをコピー',
        'Show cURL example': 'cURL 例を表示',
        'Copy cURL example': 'cURL 例をコピー',
    },
    'fr': {
        'Unlock your Wild Monkey space': 'Déverrouiller votre espace Wild Monkey',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            "Wild Monkey utilise le mot de passe de votre compte — aucun second mot de passe à retenir. Confirmez-le une fois pour afficher vos canaux et vos clés.",
        'Account password': 'Mot de passe du compte',
        'Your account password': 'Votre mot de passe de compte',
        'Unlock space': "Déverrouiller l'espace",
        'Wild Monkey space unlocked': 'Espace déverrouillé',
        'Failed to unlock space': "Échec du déverrouillage de l'espace",
        'Connection details': 'Informations de connexion',
        'Add a channel first — then your base URL and key appear here.':
            "Ajoutez d'abord un canal — votre base URL et votre clé apparaîtront ici.",
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            'Dirigez cualquier client compatible OpenAI vers cette base URL et utilisez la clé ci-dessous. Copiez-la, puis collez-la dans votre client.',
        'Base URL': 'URL de base',
        'Copy base URL': "Copier l'URL de base",
        'Copy access key': 'Copier la clé d’accès',
        'Show cURL example': 'Afficher un exemple cURL',
        'Copy cURL example': 'Copier l’exemple cURL',
    },
    'vi': {
        'Unlock your Wild Monkey space': 'Mở khóa không gian Wild Monkey của bạn',
        'Wild Monkey uses your account password — no second password to remember. Confirm it once to reveal your channels and keys.':
            'Wild Monkey dùng mật khẩu tài khoản của bạn — không cần nhớ mật khẩu thứ hai. Xác nhận một lần để hiện các kênh và khóa của bạn.',
        'Account password': 'Mật khẩu tài khoản',
        'Your account password': 'Mật khẩu tài khoản của bạn',
        'Unlock space': 'Mở khóa không gian',
        'Wild Monkey space unlocked': 'Đã mở khóa không gian',
        'Failed to unlock space': 'Mở khóa không gian thất bại',
        'Connection details': 'Thông tin kết nối',
        'Add a channel first — then your base URL and key appear here.':
            'Hãy thêm một kênh trước — base URL và khóa của bạn sẽ xuất hiện ở đây.',
        'Point any OpenAI-compatible client at this base URL and use the key below. Copy it, then paste it into your client.':
            'Trỏ bất kỳ client nào tương thích OpenAI tới base URL này và dùng khóa bên dưới. Sao chép rồi dán vào client của bạn.',
        'Base URL': 'URL cơ sở',
        'Copy base URL': 'Sao chép URL cơ sở',
        'Copy access key': 'Sao chép khóa truy cập',
        'Show cURL example': 'Xem ví dụ cURL',
        'Copy cURL example': 'Sao chép ví dụ cURL',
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

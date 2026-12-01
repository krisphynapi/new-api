#!/usr/bin/env python3
"""用户详情「常用标识」区块的 i18n 文案。按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Common identifiers',
    'IP addresses',
    'Devices',
    'Visitor IDs',
    'None',
    'Expand',
    'Collapse',
    'Blocked',
    'Shared ×{{count}}',
    '{{count}} more…',
    '{{count}} requests',
    'Block this identifier',
    'Shared identifier — blocking it affects other accounts',
    'Block all if any of these match',
    'Blocked {{count}} identifiers',
    'Blocked {{count}} identifiers, {{skipped}} skipped (shared)',
    'Failed to block identifier',
    'Blocked from the user detail panel',
    'Blocked all common IPs of this account',
    'Blocked all devices of this account',
    'Blocked all visitor IDs of this account',
    'No IP, device or visitor ID recorded for this account yet.',
    '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.',
    'View user details',
]

T = {
    'en': {k: k for k in KEYS},
    'zh': {
        'Common identifiers': '常用标识',
        'IP addresses': 'IP 地址',
        'Devices': '设备',
        'Visitor IDs': '访客 ID',
        'None': '无',
        'Expand': '展开',
        'Collapse': '收起',
        'Blocked': '已封',
        'Shared ×{{count}}': '共享 ×{{count}}',
        '{{count}} more…': '还有 {{count}} 条…',
        '{{count}} requests': '{{count}} 次请求',
        'Block this identifier': '封禁这个标识',
        'Shared identifier — blocking it affects other accounts':
            '共享标识 —— 封掉会同时影响其它账号',
        'Block all if any of these match': '检测到任一即封',
        'Blocked {{count}} identifiers': '已封禁 {{count}} 个标识',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            '已封禁 {{count}} 个标识，跳过 {{skipped}} 个（共享）',
        'Failed to block identifier': '封禁标识失败',
        'Blocked from the user detail panel': '在用户详情里封禁',
        'Blocked all common IPs of this account': '封禁该账号的全部常用 IP',
        'Blocked all devices of this account': '封禁该账号的全部设备',
        'Blocked all visitor IDs of this account': '封禁该账号的全部访客 ID',
        'No IP, device or visitor ID recorded for this account yet.':
            '该账号还没有记录任何 IP、设备或访客 ID。',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            '其中 {{count}} 个与其它账号共享 —— 封掉会同时影响那些账号。',
        'View user details': '查看用户详情',
    },
    'zh-TW': {
        'Common identifiers': '常用標識',
        'IP addresses': 'IP 位址',
        'Devices': '裝置',
        'Visitor IDs': '訪客 ID',
        'None': '無',
        'Expand': '展開',
        'Collapse': '收合',
        'Blocked': '已封',
        'Shared ×{{count}}': '共享 ×{{count}}',
        '{{count}} more…': '還有 {{count}} 筆…',
        '{{count}} requests': '{{count}} 次請求',
        'Block this identifier': '封鎖這個標識',
        'Shared identifier — blocking it affects other accounts':
            '共享標識 —— 封掉會同時影響其它帳號',
        'Block all if any of these match': '偵測到任一即封',
        'Blocked {{count}} identifiers': '已封鎖 {{count}} 個標識',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            '已封鎖 {{count}} 個標識，略過 {{skipped}} 個（共享）',
        'Failed to block identifier': '封鎖標識失敗',
        'Blocked from the user detail panel': '在使用者詳情裡封鎖',
        'Blocked all common IPs of this account': '封鎖該帳號的全部常用 IP',
        'Blocked all devices of this account': '封鎖該帳號的全部裝置',
        'Blocked all visitor IDs of this account': '封鎖該帳號的全部訪客 ID',
        'No IP, device or visitor ID recorded for this account yet.':
            '該帳號還沒有記錄任何 IP、裝置或訪客 ID。',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            '其中 {{count}} 個與其它帳號共享 —— 封掉會同時影響那些帳號。',
        'View user details': '檢視使用者詳情',
    },
    'ru': {
        'Common identifiers': 'Частые идентификаторы',
        'IP addresses': 'IP-адреса',
        'Devices': 'Устройства',
        'Visitor IDs': 'ID посетителей',
        'None': 'Нет',
        'Expand': 'Развернуть',
        'Collapse': 'Свернуть',
        'Blocked': 'Заблокирован',
        'Shared ×{{count}}': 'Общий ×{{count}}',
        '{{count}} more…': 'ещё {{count}}…',
        '{{count}} requests': '{{count}} запросов',
        'Block this identifier': 'Заблокировать этот идентификатор',
        'Shared identifier — blocking it affects other accounts':
            'Общий идентификатор — блокировка затронет другие аккаунты',
        'Block all if any of these match': 'Заблокировать при совпадении любого',
        'Blocked {{count}} identifiers': 'Заблокировано идентификаторов: {{count}}',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            'Заблокировано: {{count}}, пропущено (общие): {{skipped}}',
        'Failed to block identifier': 'Не удалось заблокировать идентификатор',
        'Blocked from the user detail panel': 'Заблокировано из карточки пользователя',
        'Blocked all common IPs of this account': 'Заблокированы все частые IP этого аккаунта',
        'Blocked all devices of this account': 'Заблокированы все устройства этого аккаунта',
        'Blocked all visitor IDs of this account': 'Заблокированы все ID посетителей этого аккаунта',
        'No IP, device or visitor ID recorded for this account yet.':
            'Для этого аккаунта ещё не зафиксировано ни IP, ни устройств, ни ID посетителей.',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            '{{count}} из них общие с другими аккаунтами — блокировка затронет и их.',
        'View user details': 'Подробнее о пользователе',
    },
    'ja': {
        'Common identifiers': 'よく使う識別子',
        'IP addresses': 'IP アドレス',
        'Devices': 'デバイス',
        'Visitor IDs': '-visitor ID',
        'None': 'なし',
        'Expand': '展開',
        'Collapse': '折りたたむ',
        'Blocked': 'ブロック済み',
        'Shared ×{{count}}': '共有 ×{{count}}',
        '{{count}} more…': 'ほか {{count}} 件…',
        '{{count}} requests': '{{count}} 回のリクエスト',
        'Block this identifier': 'この識別子をブロック',
        'Shared identifier — blocking it affects other accounts':
            '共有識別子 —— ブロックすると他のアカウントにも影響します',
        'Block all if any of these match': 'いずれか一致で全てブロック',
        'Blocked {{count}} identifiers': '{{count}} 件の識別子をブロックしました',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            '{{count}} 件をブロック、{{skipped}} 件は共有のためスキップ',
        'Failed to block identifier': '識別子のブロックに失敗しました',
        'Blocked from the user detail panel': 'ユーザー詳細からブロック',
        'Blocked all common IPs of this account': 'このアカウントの常用 IP をすべてブロック',
        'Blocked all devices of this account': 'このアカウントのデバイスをすべてブロック',
        'Blocked all visitor IDs of this account': 'このアカウントの visitor ID をすべてブロック',
        'No IP, device or visitor ID recorded for this account yet.':
            'このアカウントにはまだ IP・デバイス・visitor ID が記録されていません。',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            'うち {{count}} 件は他アカウントと共有です — ブロックするとそれらのアカウントにも影響します。',
        'View user details': 'ユーザー詳細を表示',
    },
    'fr': {
        'Common identifiers': 'Identifiants courants',
        'IP addresses': 'Adresses IP',
        'Devices': 'Appareils',
        'Visitor IDs': 'ID visiteurs',
        'None': 'Aucun',
        'Expand': 'Déplier',
        'Collapse': 'Replier',
        'Blocked': 'Bloqué',
        'Shared ×{{count}}': 'Partagé ×{{count}}',
        '{{count}} more…': '{{count}} de plus…',
        '{{count}} requests': '{{count}} requêtes',
        'Block this identifier': 'Bloquer cet identifiant',
        'Shared identifier — blocking it affects other accounts':
            'Identifiant partagé — le bloquer affecterait aussi les autres comptes',
        'Block all if any of these match': 'Bloquer si l’un d’eux correspond',
        'Blocked {{count}} identifiers': '{{count}} identifiants bloqués',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            '{{count}} identifiants bloqués, {{skipped}} ignorés (partagés)',
        'Failed to block identifier': 'Échec du blocage de l’identifiant',
        'Blocked from the user detail panel': 'Bloqué depuis la fiche utilisateur',
        'Blocked all common IPs of this account': 'Toutes les IP courantes du compte bloquées',
        'Blocked all devices of this account': 'Tous les appareils du compte bloqués',
        'Blocked all visitor IDs of this account': 'Tous les ID visiteurs du compte bloqués',
        'No IP, device or visitor ID recorded for this account yet.':
            'Aucune IP, aucun appareil et aucun ID visiteur n’a encore été enregistré pour ce compte.',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            '{{count}} d’entre eux sont partagés avec d’autres comptes — les bloquer les affecterait aussi.',
        'View user details': 'Voir les détails de l’utilisateur',
    },
    'vi': {
        'Common identifiers': 'Định danh thường dùng',
        'IP addresses': 'Địa chỉ IP',
        'Devices': 'Thiết bị',
        'Visitor IDs': 'ID khách truy cập',
        'None': 'Không có',
        'Expand': 'Mở rộng',
        'Collapse': 'Thu gọn',
        'Blocked': 'Đã khóa',
        'Shared ×{{count}}': 'Chia sẻ ×{{count}}',
        '{{count}} more…': 'thêm {{count}}…',
        '{{count}} requests': '{{count}} yêu cầu',
        'Block this identifier': 'Khóa định danh này',
        'Shared identifier — blocking it affects other accounts':
            'Định danh dùng chung — khóa sẽ ảnh hưởng các tài khoản khác',
        'Block all if any of these match': 'Khóa tất cả nếu có bất kỳ mục nào khớp',
        'Blocked {{count}} identifiers': 'Đã khóa {{count}} định danh',
        'Blocked {{count}} identifiers, {{skipped}} skipped (shared)':
            'Đã khóa {{count}} định danh, bỏ qua {{skipped}} (dùng chung)',
        'Failed to block identifier': 'Khóa định danh thất bại',
        'Blocked from the user detail panel': 'Khóa từ bảng thông tin người dùng',
        'Blocked all common IPs of this account': 'Đã khóa toàn bộ IP thường dùng của tài khoản',
        'Blocked all devices of this account': 'Đã khóa toàn bộ thiết bị của tài khoản',
        'Blocked all visitor IDs of this account': 'Đã khóa toàn bộ ID khách truy cập của tài khoản',
        'No IP, device or visitor ID recorded for this account yet.':
            'Tài khoản này chưa ghi nhận IP, thiết bị hay ID khách truy cập nào.',
        '{{count}} of them are shared with other accounts — blocking them would affect those accounts too.':
            '{{count}} trong số đó dùng chung với tài khoản khác — khóa sẽ ảnh hưởng cả những tài khoản đó.',
        'View user details': 'Xem thông tin người dùng',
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

#!/usr/bin/env python3
"""野生猴子运营看板的 i18n 文案。按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Wild Monkey Operations',
    'Last hour',
    'Last 24 hours',
    'Last 7 days',
    'Last 30 days',
    'All time',
    'all time',
    'enabled',
    'registered',
    'failed',
    'channels',
    'Top users',
    'Wild Monkey usage ranked by revenue.',
    'No Wild Monkey usage yet',
    'All channels',
    'Every Wild Monkey channel on this site, ranked by revenue.',
    'Owner',
    'Last used',
]

T = {
    'en': {k: k for k in KEYS},
    'zh': {
        'Wild Monkey Operations': '野生猴子运营看板',
        'Last hour': '最近 1 小时',
        'Last 24 hours': '最近 24 小时',
        'Last 7 days': '最近 7 天',
        'Last 30 days': '最近 30 天',
        'All time': '全部时间',
        'all time': '累计',
        'enabled': '启用中',
        'registered': '已开通',
        'failed': '失败',
        'channels': '个渠道',
        'Top users': '用户排行',
        'Wild Monkey usage ranked by revenue.': '按消费金额排的野生猴子用量。',
        'No Wild Monkey usage yet': '还没有野生猴子用量',
        'All channels': '全部渠道',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            '本站所有野生猴子渠道，按消费金额排序。',
        'Owner': '所属账号',
        'Last used': '最近使用',
    },
    'zh-TW': {
        'Wild Monkey Operations': '野生猴子營運看板',
        'Last hour': '最近 1 小時',
        'Last 24 hours': '最近 24 小時',
        'Last 7 days': '最近 7 天',
        'Last 30 days': '最近 30 天',
        'All time': '全部時間',
        'all time': '累計',
        'enabled': '啟用中',
        'registered': '已開通',
        'failed': '失敗',
        'channels': '個渠道',
        'Top users': '使用者排行',
        'Wild Monkey usage ranked by revenue.': '按消費金額排序的野生猴子用量。',
        'No Wild Monkey usage yet': '還沒有野生猴子用量',
        'All channels': '全部渠道',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            '本站所有野生猴子渠道，按消費金額排序。',
        'Owner': '所屬帳號',
        'Last used': '最近使用',
    },
    'ru': {
        'Wild Monkey Operations': 'Панель Wild Monkey',
        'Last hour': 'Последний час',
        'Last 24 hours': 'Последние 24 часа',
        'Last 7 days': 'Последние 7 дней',
        'Last 30 days': 'Последние 30 дней',
        'All time': 'За всё время',
        'all time': 'всего',
        'enabled': 'включено',
        'registered': 'подключено',
        'failed': 'ошибок',
        'channels': 'каналов',
        'Top users': 'Топ пользователей',
        'Wild Monkey usage ranked by revenue.': 'Использование Wild Monkey по сумме оплаты.',
        'No Wild Monkey usage yet': 'Пока нет использования Wild Monkey',
        'All channels': 'Все каналы',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            'Все каналы Wild Monkey на сайте, по сумме оплаты.',
        'Owner': 'Владелец',
        'Last used': 'Последнее использование',
    },
    'ja': {
        'Wild Monkey Operations': 'Wild Monkey 運営ダッシュボード',
        'Last hour': '直近 1 時間',
        'Last 24 hours': '直近 24 時間',
        'Last 7 days': '直近 7 日間',
        'Last 30 days': '直近 30 日間',
        'All time': '全期間',
        'all time': '累計',
        'enabled': '有効',
        'registered': '登録済み',
        'failed': '失敗',
        'channels': 'チャネル',
        'Top users': 'ユーザー上位',
        'Wild Monkey usage ranked by revenue.': '利用額順に並べた Wild Monkey の利用状況。',
        'No Wild Monkey usage yet': 'Wild Monkey の利用はまだありません',
        'All channels': 'すべてのチャネル',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            '当サイトの Wild Monkey 全チャネル（利用額順）。',
        'Owner': '所有者',
        'Last used': '最終利用',
    },
    'fr': {
        'Wild Monkey Operations': 'Tableau de bord Wild Monkey',
        'Last hour': 'Dernière heure',
        'Last 24 hours': 'Dernières 24 heures',
        'Last 7 days': '7 derniers jours',
        'Last 30 days': '30 derniers jours',
        'All time': 'Depuis toujours',
        'all time': 'au total',
        'enabled': 'actifs',
        'registered': 'inscrits',
        'failed': 'échecs',
        'channels': 'canaux',
        'Top users': 'Principaux utilisateurs',
        'Wild Monkey usage ranked by revenue.': 'Utilisation de Wild Monkey classée par montants.',
        'No Wild Monkey usage yet': 'Aucune utilisation de Wild Monkey pour l’instant',
        'All channels': 'Tous les canaux',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            'Tous les canaux Wild Monkey du site, classés par montants.',
        'Owner': 'Propriétaire',
        'Last used': 'Dernière utilisation',
    },
    'vi': {
        'Wild Monkey Operations': 'Bảng vận hành Wild Monkey',
        'Last hour': '1 giờ qua',
        'Last 24 hours': '24 giờ qua',
        'Last 7 days': '7 ngày qua',
        'Last 30 days': '30 ngày qua',
        'All time': 'Toàn bộ thời gian',
        'all time': 'tổng',
        'enabled': 'đang bật',
        'registered': 'đã đăng ký',
        'failed': 'thất bại',
        'channels': 'kênh',
        'Top users': 'Người dùng top',
        'Wild Monkey usage ranked by revenue.': 'Mức sử dụng Wild Monkey xếp theo chi phí.',
        'No Wild Monkey usage yet': 'Chưa có mức sử dụng Wild Monkey nào',
        'All channels': 'Tất cả kênh',
        'Every Wild Monkey channel on this site, ranked by revenue.':
            'Tất cả kênh Wild Monkey trên site, xếp theo chi phí.',
        'Owner': 'Chủ sở hữu',
        'Last used': 'Dùng lần cuối',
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

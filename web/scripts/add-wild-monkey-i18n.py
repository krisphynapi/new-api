#!/usr/bin/env python3
"""spec340 野生猴子（Wild Monkey）页面的 i18n key，按行最小插入。"""
import json
import io
import os

BASE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'src', 'i18n', 'locales')

KEYS = [
    'Wild Monkey', 'Your data stays yours', 'Your channels', 'Your upstream keys are encrypted at rest and never shown to staff.',
    'Wild Monkey is isolated from every other part of this platform.',
    'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.',
    'No prompt, no answer, no code is ever written to our database or logs.',
    'We only ever see byte counters — never content.',
    'Pricing', 'billed on total bytes sent and received', 'Up to {count} channels',
    'Create your Wild Monkey space',
    'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.',
    'Space password', 'At least 8 characters', 'Create space', 'Wild Monkey space created',
    'Failed to create space', 'Requests', 'Upload', 'Download', 'Charged',
    'Each channel points at one upstream. Give the access key to your client.',
    'Add channel', 'No channels yet. Add one to start forwarding.',
    'Channel name', 'Upstream URL', 'Upstream key', 'System prompt handling',
    'Create channel', 'Channel created', 'Failed to create channel',
    'Copy this key now — it will not be shown again in full.',
    'Access key', 'Regenerate', 'New access key generated', 'Failed to generate key',
    'Channel deleted', 'Failed to delete channel', 'Delete', 'Traffic',
    'Recent usage', 'Byte-level accounting for every request you made.', 'No usage yet.',
    'My upstream', 'wild_monkey_status_success', 'wild_monkey_status_failed',
    'wild_monkey_status_upstream_error',
]

T = {
    'en': {
        'Wild Monkey': 'Wild Monkey',
        'Your data stays yours': 'Your data stays yours',
        'Your channels': 'Your channels',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            'Your upstream keys are encrypted at rest and never shown to staff.',
        'Wild Monkey is isolated from every other part of this platform.':
            'Wild Monkey is isolated from every other part of this platform.',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.',
        'No prompt, no answer, no code is ever written to our database or logs.':
            'No prompt, no answer, no code is ever written to our database or logs.',
        'We only ever see byte counters — never content.':
            'We only ever see byte counters — never content.',
        'Pricing': 'Pricing',
        'billed on total bytes sent and received':
            'billed on total bytes sent and received',
        'Up to {count} channels': 'Up to {count} channels',
        'Create your Wild Monkey space': 'Create your Wild Monkey space',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.',
        'Space password': 'Space password',
        'At least 8 characters': 'At least 8 characters',
        'Create space': 'Create space',
        'Wild Monkey space created': 'Wild Monkey space created',
        'Failed to create space': 'Failed to create space',
        'Requests': 'Requests',
        'Upload': 'Upload',
        'Download': 'Download',
        'Charged': 'Charged',
        'Each channel points at one upstream. Give the access key to your client.':
            'Each channel points at one upstream. Give the access key to your client.',
        'Add channel': 'Add channel',
        'No channels yet. Add one to start forwarding.':
            'No channels yet. Add one to start forwarding.',
        'Channel name': 'Channel name',
        'Upstream URL': 'Upstream URL',
        'Upstream key': 'Upstream key',
        'System prompt handling': 'System prompt handling',
        'Create channel': 'Create channel',
        'Channel created': 'Channel created',
        'Failed to create channel': 'Failed to create channel',
        'Copy this key now — it will not be shown again in full.':
            'Copy this key now — it will not be shown again in full.',
        'Access key': 'Access key',
        'Regenerate': 'Regenerate',
        'New access key generated': 'New access key generated',
        'Failed to generate key': 'Failed to generate key',
        'Channel deleted': 'Channel deleted',
        'Failed to delete channel': 'Failed to delete channel',
        'Delete': 'Delete',
        'Traffic': 'Traffic',
        'Recent usage': 'Recent usage',
        'Byte-level accounting for every request you made.':
            'Byte-level accounting for every request you made.',
        'No usage yet.': 'No usage yet.',
        'My upstream': 'My upstream',
        'wild_monkey_status_success': 'Success',
        'wild_monkey_status_failed': 'Failed',
        'wild_monkey_status_upstream_error': 'Upstream error',
    },
    'zh': {
        'Wild Monkey': '野生猴子',
        'Your data stays yours': '你的数据只属于你',
        'Your channels': '你的渠道',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            '你的上游 Key 落库即加密，任何员工都无法查看。',
        'Wild Monkey is isolated from every other part of this platform.':
            '野生猴子与本平台的其它业务完全隔离，互不干扰。',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            '我们从不读取、记录、存储或查看你的请求体与响应体内容。只统计进出字节数，用于公平计费。',
        'No prompt, no answer, no code is ever written to our database or logs.':
            '你的提示词、回答、代码，绝不会写入我们的数据库或日志。',
        'We only ever see byte counters — never content.':
            '我们只看得到字节计数器，永远看不到内容。',
        'Pricing': '计费方式',
        'billed on total bytes sent and received': '按上下行字节合计计费',
        'Up to {count} channels': '最多 {count} 个渠道',
        'Create your Wild Monkey space': '创建你的野生猴子空间',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            '设定一个密码，它就是你在野生猴子的身份凭证 —— 以后输入同一个密码即可回到自己的渠道。',
        'Space password': '空间密码',
        'At least 8 characters': '至少 8 个字符',
        'Create space': '创建空间',
        'Wild Monkey space created': '野生猴子空间创建成功',
        'Failed to create space': '创建空间失败',
        'Requests': '请求数',
        'Upload': '上行',
        'Download': '下行',
        'Charged': '已扣费',
        'Each channel points at one upstream. Give the access key to your client.':
            '每个渠道指向一个上游。把调用密钥交给你的客户端即可。',
        'Add channel': '添加渠道',
        'No channels yet. Add one to start forwarding.':
            '还没有渠道。添加一个即可开始转发。',
        'Channel name': '渠道名称',
        'Upstream URL': '上游地址',
        'Upstream key': '上游 Key',
        'System prompt handling': '系统提示词处理方式',
        'Create channel': '创建渠道',
        'Channel created': '渠道创建成功',
        'Failed to create channel': '创建渠道失败',
        'Copy this key now — it will not be shown again in full.':
            '请立即复制该密钥 —— 之后不再完整显示。',
        'Access key': '调用密钥',
        'Regenerate': '重新生成',
        'New access key generated': '新密钥已生成',
        'Failed to generate key': '生成密钥失败',
        'Channel deleted': '渠道已删除',
        'Failed to delete channel': '删除渠道失败',
        'Delete': '删除',
        'Traffic': '流量',
        'Recent usage': '最近用量',
        'Byte-level accounting for every request you made.':
            '你每次请求的字节级计费明细。',
        'No usage yet.': '暂无用量。',
        'My upstream': '我的上游',
        'wild_monkey_status_success': '成功',
        'wild_monkey_status_failed': '失败',
        'wild_monkey_status_upstream_error': '上游错误',
    },
    'zh-TW': {
        'Wild Monkey': '野生猴子',
        'Your data stays yours': '你的資料只屬於你',
        'Your channels': '你的渠道',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            '你的上游 Key 落庫即加密，任何員工都無法檢視。',
        'Wild Monkey is isolated from every other part of this platform.':
            '野生猴子與本平台的其它業務完全隔離，互不干擾。',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            '我們從不讀取、記錄、儲存或檢視你的請求體與回應體內容。只統計進出位元組數，用於公平計費。',
        'No prompt, no answer, no code is ever written to our database or logs.':
            '你的提示詞、回答、程式碼，絕不會寫入我們的資料庫或日誌。',
        'We only ever see byte counters — never content.':
            '我們只看得到位元組計數器，永遠看不到內容。',
        'Pricing': '計費方式',
        'billed on total bytes sent and received': '按上下行位元組合計計費',
        'Up to {count} channels': '最多 {count} 個渠道',
        'Create your Wild Monkey space': '建立你的野生猴子空間',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            '設定一個密碼，它就是你在野生猴子的身分憑證 —— 以後輸入同一個密碼即可回到自己的渠道。',
        'Space password': '空間密碼',
        'At least 8 characters': '至少 8 個字元',
        'Create space': '建立空間',
        'Wild Monkey space created': '野生猴子空間建立成功',
        'Failed to create space': '建立空間失敗',
        'Requests': '請求數',
        'Upload': '上行',
        'Download': '下行',
        'Charged': '已扣費',
        'Each channel points at one upstream. Give the access key to your client.':
            '每個渠道指向一個上游。把呼叫密鑰交給你的用戶端即可。',
        'Add channel': '新增渠道',
        'No channels yet. Add one to start forwarding.':
            '還沒有渠道。新增一個即可開始轉發。',
        'Channel name': '渠道名稱',
        'Upstream URL': '上游網址',
        'Upstream key': '上游 Key',
        'System prompt handling': '系統提示詞處理方式',
        'Create channel': '建立渠道',
        'Channel created': '渠道建立成功',
        'Failed to create channel': '建立渠道失敗',
        'Copy this key now — it will not be shown again in full.':
            '請立即複製該密鑰 —— 之後不再完整顯示。',
        'Access key': '呼叫密鑰',
        'Regenerate': '重新產生',
        'New access key generated': '新密鑰已產生',
        'Failed to generate key': '產生密鑰失敗',
        'Channel deleted': '渠道已刪除',
        'Failed to delete channel': '刪除渠道失敗',
        'Delete': '刪除',
        'Traffic': '流量',
        'Recent usage': '最近用量',
        'Byte-level accounting for every request you made.':
            '你每次請求的位元組級計費明細。',
        'No usage yet.': '暫無用量。',
        'My upstream': '我的上游',
        'wild_monkey_status_success': '成功',
        'wild_monkey_status_failed': '失敗',
        'wild_monkey_status_upstream_error': '上游錯誤',
    },
    'fr': {
        'Wild Monkey': 'Wild Monkey',
        'Your data stays yours': 'Vos données restent les vôtres',
        'Your channels': 'Vos canaux',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            'Vos clés amont sont chiffrées au repos et jamais affichées au personnel.',
        'Wild Monkey is isolated from every other part of this platform.':
            'Wild Monkey est isolé de toutes les autres parties de cette plateforme.',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            "Nous ne lisons, n'enregistrons, ne stockons et n'examinons jamais vos corps de requête ou de réponse. Nous comptons uniquement les octets entrants et sortants afin de vous facturer équitablement.",
        'No prompt, no answer, no code is ever written to our database or logs.':
            'Aucun prompt, aucune réponse, aucun code n’est jamais écrit dans notre base de données ou nos journaux.',
        'We only ever see byte counters — never content.':
            'Nous ne voyons que des compteurs d’octets — jamais le contenu.',
        'Pricing': 'Tarification',
        'billed on total bytes sent and received':
            'facturé sur le total des octets envoyés et reçus',
        'Up to {count} channels': 'Jusqu’à {count} canaux',
        'Create your Wild Monkey space': 'Créez votre espace Wild Monkey',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            'Choisissez un mot de passe. Il devient votre identité dans Wild Monkey — le même mot de passe vous ramène à vos canaux.',
        'Space password': 'Mot de passe de l’espace',
        'At least 8 characters': 'Au moins 8 caractères',
        'Create space': 'Créer l’espace',
        'Wild Monkey space created': 'Espace Wild Monkey créé',
        'Failed to create space': 'Échec de la création de l’espace',
        'Requests': 'Requêtes',
        'Upload': 'Envoi',
        'Download': 'Réception',
        'Charged': 'Facturé',
        'Each channel points at one upstream. Give the access key to your client.':
            'Chaque canal pointe vers un amont. Donnez la clé d’accès à votre client.',
        'Add channel': 'Ajouter un canal',
        'No channels yet. Add one to start forwarding.':
            'Aucun canal pour l’instant. Ajoutez-en un pour commencer la redirection.',
        'Channel name': 'Nom du canal',
        'Upstream URL': 'URL amont',
        'Upstream key': 'Clé amont',
        'System prompt handling': 'Traitement du prompt système',
        'Create channel': 'Créer le canal',
        'Channel created': 'Canal créé',
        'Failed to create channel': 'Échec de la création du canal',
        'Copy this key now — it will not be shown again in full.':
            'Copiez cette clé maintenant — elle ne sera plus affichée en entier.',
        'Access key': 'Clé d’accès',
        'Regenerate': 'Régénérer',
        'New access key generated': 'Nouvelle clé d’accès générée',
        'Failed to generate key': 'Échec de la génération de la clé',
        'Channel deleted': 'Canal supprimé',
        'Failed to delete channel': 'Échec de la suppression du canal',
        'Delete': 'Supprimer',
        'Traffic': 'Trafic',
        'Recent usage': 'Utilisation récente',
        'Byte-level accounting for every request you made.':
            'Comptabilisation à l’octet près de chaque requête que vous avez faite.',
        'No usage yet.': 'Aucune utilisation pour l’instant.',
        'My upstream': 'Mon amont',
        'wild_monkey_status_success': 'Succès',
        'wild_monkey_status_failed': 'Échec',
        'wild_monkey_status_upstream_error': 'Erreur amont',
    },
    'ru': {
        'Wild Monkey': 'Wild Monkey',
        'Your data stays yours': 'Ваши данные принадлежат вам',
        'Your channels': 'Ваши каналы',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            'Ваши ключи upstream хранятся в зашифрованном виде и никогда не показываются сотрудникам.',
        'Wild Monkey is isolated from every other part of this platform.':
            'Wild Monkey изолирован от всех остальных частей платформы.',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            'Мы никогда не читаем, не логируем, не храним и не проверяем тела запросов и ответов. Мы считаем только байты, входящие и исходящие, чтобы честно выставить счёт.',
        'No prompt, no answer, no code is ever written to our database or logs.':
            'Ни один промпт, ответ или код никогда не попадает в нашу базу данных или логи.',
        'We only ever see byte counters — never content.':
            'Мы видим только счётчики байтов — никогда содержимое.',
        'Pricing': 'Тарификация',
        'billed on total bytes sent and received':
            'оплата за суммарный объём отправленных и принятых байтов',
        'Up to {count} channels': 'До {count} каналов',
        'Create your Wild Monkey space': 'Создайте пространство Wild Monkey',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            'Выберите пароль. Он станет вашей личностью в Wild Monkey — тот же пароль возвращает вас к своим каналам.',
        'Space password': 'Пароль пространства',
        'At least 8 characters': 'Не менее 8 символов',
        'Create space': 'Создать пространство',
        'Wild Monkey space created': 'Пространство Wild Monkey создано',
        'Failed to create space': 'Не удалось создать пространство',
        'Requests': 'Запросы',
        'Upload': 'Отправлено',
        'Download': 'Получено',
        'Charged': 'Списано',
        'Each channel points at one upstream. Give the access key to your client.':
            'Каждый канал указывает на один upstream. Передайте ключ доступа клиенту.',
        'Add channel': 'Добавить канал',
        'No channels yet. Add one to start forwarding.':
            'Каналов пока нет. Добавьте один, чтобы начать пересылку.',
        'Channel name': 'Название канала',
        'Upstream URL': 'URL upstream',
        'Upstream key': 'Ключ upstream',
        'System prompt handling': 'Обработка системного промпта',
        'Create channel': 'Создать канал',
        'Channel created': 'Канал создан',
        'Failed to create channel': 'Не удалось создать канал',
        'Copy this key now — it will not be shown again in full.':
            'Скопируйте этот ключ сейчас — позже он не будет показан полностью.',
        'Access key': 'Ключ доступа',
        'Regenerate': 'Перевыпустить',
        'New access key generated': 'Новый ключ доступа создан',
        'Failed to generate key': 'Не удалось создать ключ',
        'Channel deleted': 'Канал удалён',
        'Failed to delete channel': 'Не удалось удалить канал',
        'Delete': 'Удалить',
        'Traffic': 'Трафик',
        'Recent usage': 'Последнее использование',
        'Byte-level accounting for every request you made.':
            'Побайтовый учёт каждого вашего запроса.',
        'No usage yet.': 'Пока нет использования.',
        'My upstream': 'Мой upstream',
        'wild_monkey_status_success': 'Успешно',
        'wild_monkey_status_failed': 'Ошибка',
        'wild_monkey_status_upstream_error': 'Ошибка upstream',
    },
    'ja': {
        'Wild Monkey': 'Wild Monkey',
        'Your data stays yours': 'あなたのデータはあなたのものです',
        'Your channels': 'あなたのチャネル',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            'アップストリームのキーは保存時に暗号化され、スタッフにも開示されません。',
        'Wild Monkey is isolated from every other part of this platform.':
            'Wild Monkey は本プラットフォームの他の部分から完全に分離されています。',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            'リクエストボディもレスポンスボディも—we は読まず、記録せず、保存せず、閲覧しません。公平な課金のために、送信・受信バイト数のみを計測します。',
        'No prompt, no answer, no code is ever written to our database or logs.':
            'プロンプトも回答もコードも、私たちのデータベースやログに書き込まれることはありません。',
        'We only ever see byte counters — never content.':
            '私たちが見るのはバイトカウンタのみ — 内容ではありません。',
        'Pricing': '料金',
        'billed on total bytes sent and received':
            '送信＋受信バイト数の合計で課金されます',
        'Up to {count} channels': '最大 {count} チャネル',
        'Create your Wild Monkey space': 'Wild Monkey スペースを作成',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            'パスワードを決めてください。それが Wild Monkey でのあなたの身元になり、同じパスワードで自分のチャネルに戻れます。',
        'Space password': 'スペースのパスワード',
        'At least 8 characters': '8 文字以上',
        'Create space': 'スペースを作成',
        'Wild Monkey space created': 'Wild Monkey スペースを作成しました',
        'Failed to create space': 'スペースの作成に失敗しました',
        'Requests': 'リクエスト数',
        'Upload': '送信',
        'Download': '受信',
        'Charged': '課金額',
        'Each channel points at one upstream. Give the access key to your client.':
            '各チャネルは 1 つのアップストリームを指します。アクセスキーをクライアントに渡してください。',
        'Add channel': 'チャネルを追加',
        'No channels yet. Add one to start forwarding.':
            'まだチャネルがありません。追加して転送を開始してください。',
        'Channel name': 'チャネル名',
        'Upstream URL': 'アップストリーム URL',
        'Upstream key': 'アップストリームキー',
        'System prompt handling': 'システムプロンプトの扱い',
        'Create channel': 'チャネルを作成',
        'Channel created': 'チャネルを作成しました',
        'Failed to create channel': 'チャネルの作成に失敗しました',
        'Copy this key now — it will not be shown again in full.':
            '今すぐこのキーをコピーしてください — 以降は完全には表示されません。',
        'Access key': 'アクセスキー',
        'Regenerate': '再生成',
        'New access key generated': '新しいアクセスキーを生成しました',
        'Failed to generate key': 'キーの生成に失敗しました',
        'Channel deleted': 'チャネルを削除しました',
        'Failed to delete channel': 'チャネルの削除に失敗しました',
        'Delete': '削除',
        'Traffic': 'トラフィック',
        'Recent usage': '最近の利用状況',
        'Byte-level accounting for every request you made.':
            'すべてのリクエストをバイト単位で記録しています。',
        'No usage yet.': 'まだ利用はありません。',
        'My upstream': 'マイアップストリーム',
        'wild_monkey_status_success': '成功',
        'wild_monkey_status_failed': '失敗',
        'wild_monkey_status_upstream_error': 'アップストリームエラー',
    },
    'vi': {
        'Wild Monkey': 'Wild Monkey',
        'Your data stays yours': 'Dữ liệu của bạn thuộc về bạn',
        'Your channels': 'Các kênh của bạn',
        'Your upstream keys are encrypted at rest and never shown to staff.':
            'Khóa upstream của bạn được mã hóa khi lưu trữ và không bao giờ hiển thị cho nhân viên.',
        'Wild Monkey is isolated from every other part of this platform.':
            'Wild Monkey được tách biệt hoàn toàn khỏi mọi phần khác của nền tảng này.',
        'We never read, log, store or inspect your request bodies or response bodies. We only count how many bytes go in and out so we can charge you fairly.':
            'Chúng tôi không bao giờ đọc, ghi nhật ký, lưu trữ hay kiểm tra nội dung yêu cầu và phản hồi của bạn. Chúng tôi chỉ đếm số byte vào và ra để tính phí công bằng.',
        'No prompt, no answer, no code is ever written to our database or logs.':
            'Không prompt, câu trả lời hay mã nào của bạn bao giờ được ghi vào cơ sở dữ liệu hay nhật ký của chúng tôi.',
        'We only ever see byte counters — never content.':
            'Chúng tôi chỉ thấy bộ đếm byte — không bao giờ thấy nội dung.',
        'Pricing': 'Giá',
        'billed on total bytes sent and received':
            'tính phí trên tổng số byte gửi đi và nhận về',
        'Up to {count} channels': 'Tối đa {count} kênh',
        'Create your Wild Monkey space': 'Tạo không gian Wild Monkey của bạn',
        'Pick a password. It becomes your identity in Wild Monkey — the same password returns you to your own channels.':
            'Hãy chọn một mật khẩu. Đó là danh tính của bạn trong Wild Monkey — cùng mật khẩu sẽ đưa bạn trở lại các kênh của mình.',
        'Space password': 'Mật khẩu không gian',
        'At least 8 characters': 'Ít nhất 8 ký tự',
        'Create space': 'Tạo không gian',
        'Wild Monkey space created': 'Đã tạo không gian Wild Monkey',
        'Failed to create space': 'Tạo không gian thất bại',
        'Requests': 'Số yêu cầu',
        'Upload': 'Tải lên',
        'Download': 'Tải xuống',
        'Charged': 'Đã tính phí',
        'Each channel points at one upstream. Give the access key to your client.':
            'Mỗi kênh trỏ tới một upstream. Hãy đưa khóa truy cập cho client của bạn.',
        'Add channel': 'Thêm kênh',
        'No channels yet. Add one to start forwarding.':
            'Chưa có kênh nào. Thêm một kênh để bắt đầu chuyển tiếp.',
        'Channel name': 'Tên kênh',
        'Upstream URL': 'URL upstream',
        'Upstream key': 'Khóa upstream',
        'System prompt handling': 'Cách xử lý system prompt',
        'Create channel': 'Tạo kênh',
        'Channel created': 'Đã tạo kênh',
        'Failed to create channel': 'Tạo kênh thất bại',
        'Copy this key now — it will not be shown again in full.':
            'Hãy sao chép khóa này ngay — sau đó sẽ không hiển thị đầy đủ nữa.',
        'Access key': 'Khóa truy cập',
        'Regenerate': 'Tạo lại',
        'New access key generated': 'Đã tạo khóa truy cập mới',
        'Failed to generate key': 'Tạo khóa thất bại',
        'Channel deleted': 'Đã xóa kênh',
        'Failed to delete channel': 'Xóa kênh thất bại',
        'Delete': 'Xóa',
        'Traffic': 'Lưu lượng',
        'Recent usage': 'Sử dụng gần đây',
        'Byte-level accounting for every request you made.':
            'Ghi nhận theo byte cho mọi yêu cầu bạn đã thực hiện.',
        'No usage yet.': 'Chưa có dữ liệu sử dụng.',
        'My upstream': 'Upstream của tôi',
        'wild_monkey_status_success': 'Thành công',
        'wild_monkey_status_failed': 'Thất bại',
        'wild_monkey_status_upstream_error': 'Lỗi upstream',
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

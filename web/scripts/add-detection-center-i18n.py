#!/usr/bin/env python3
"""检测中心（原模型指纹页）改名与记录详情弹层的 i18n key，按行最小插入。"""
import io
import json
import os

BASE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    'src', 'i18n', 'locales',
)

KEYS = [
    'Detection Center',
    'Detection record',
    'Detection records',
    'Loading the record',
    'Failed to load the record',
    'Verdict',
    'Predicted model',
    'Model family',
    'Why this verdict',
    'This record has no scoring result yet',
    'Challenges',
    'Delete this record',
    'Record deleted',
    'Delete this record?',
    'The record and the public conclusion it wrote are removed permanently. '
    'This cannot be undone.',
    'Every finished task is public: which group and model was tested, what the '
    'bank said and how each candidate scored. Who ran it stays private. Click '
    'a record to open its details.',
]

T = {
    'en': {
        'Detection Center': 'Detection Center',
        'Detection record': 'Detection record',
        'Detection records': 'Detection records',
        'Loading the record': 'Loading the record',
        'Failed to load the record': 'Failed to load the record',
        'Verdict': 'Verdict',
        'Predicted model': 'Predicted model',
        'Model family': 'Model family',
        'Why this verdict': 'Why this verdict',
        'This record has no scoring result yet':
            'This record has no scoring result yet',
        'Challenges': 'Challenges',
        'Delete this record': 'Delete this record',
        'Record deleted': 'Record deleted',
        'Delete this record?': 'Delete this record?',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            'The record and the public conclusion it wrote are removed '
            'permanently. This cannot be undone.',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            'Every finished task is public: which group and model was tested, '
            'what the bank said and how each candidate scored. Who ran it '
            'stays private. Click a record to open its details.',
    },
    'zh': {
        'Detection Center': '检测中心',
        'Detection record': '检测记录',
        'Detection records': '检测记录',
        'Loading the record': '正在读取记录',
        'Failed to load the record': '记录读取失败',
        'Verdict': '判定结果',
        'Predicted model': '预测模型',
        'Model family': '所属家族',
        'Why this verdict': '判定依据',
        'This record has no scoring result yet': '这条记录还没有评分结果',
        'Challenges': '挑战与回答',
        'Delete this record': '删除该记录',
        'Record deleted': '记录已删除',
        'Delete this record?': '删除这条记录？',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            '记录以及它写入的公开结论会一并永久删除，无法恢复。',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            '每条跑完的任务都是公开的：测的是哪个分组哪个模型、参考库给出的结论，'
            '以及各候选模型的得分。测试人保持匿名，点击记录可查看完整详情。',
    },
    'zh-TW': {
        'Detection Center': '檢測中心',
        'Detection record': '檢測記錄',
        'Detection records': '檢測記錄',
        'Loading the record': '正在讀取記錄',
        'Failed to load the record': '記錄讀取失敗',
        'Verdict': '判定結果',
        'Predicted model': '預測模型',
        'Model family': '所屬家族',
        'Why this verdict': '判定依據',
        'This record has no scoring result yet': '這條記錄還沒有評分結果',
        'Challenges': '挑戰與回答',
        'Delete this record': '刪除該記錄',
        'Record deleted': '記錄已刪除',
        'Delete this record?': '刪除這條記錄？',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            '記錄以及它寫入的公開結論會一併永久刪除，無法恢復。',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            '每條跑完的任務都是公開的：測的是哪個分組哪個模型、參考庫給出的結論，'
            '以及各候選模型的得分。測試人保持匿名，點擊記錄可查看完整詳情。',
    },
    'fr': {
        'Detection Center': 'Centre de détection',
        'Detection record': 'Enregistrement de détection',
        'Detection records': 'Enregistrements de détection',
        'Loading the record': 'Chargement de l’enregistrement',
        'Failed to load the record': 'Échec du chargement de l’enregistrement',
        'Verdict': 'Verdict',
        'Predicted model': 'Modèle prédit',
        'Model family': 'Famille du modèle',
        'Why this verdict': 'Pourquoi ce verdict',
        'This record has no scoring result yet':
            'Cet enregistrement n’a pas encore de résultat de scoring',
        'Challenges': 'Défis et réponses',
        'Delete this record': 'Supprimer cet enregistrement',
        'Record deleted': 'Enregistrement supprimé',
        'Delete this record?': 'Supprimer cet enregistrement ?',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            'L’enregistrement et la conclusion publique qu’il a écrite sont '
            'supprimés définitivement. Cette action est irréversible.',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            'Chaque tâche terminée est publique : le groupe et le modèle '
            'testés, le verdict de la banque et le score de chaque candidat. '
            'L’auteur du test reste anonyme. Cliquez sur un enregistrement '
            'pour voir son détail.',
    },
    'ja': {
        'Detection Center': '検出センター',
        'Detection record': '検出記録',
        'Detection records': '検出記録',
        'Loading the record': '記録を読み込み中',
        'Failed to load the record': '記録の読み込みに失敗しました',
        'Verdict': '判定結果',
        'Predicted model': '推定モデル',
        'Model family': 'モデルファミリー',
        'Why this verdict': '判定の根拠',
        'This record has no scoring result yet': 'この記録にはまだ採点結果がありません',
        'Challenges': 'チャレンジと回答',
        'Delete this record': 'この記録を削除',
        'Record deleted': '記録を削除しました',
        'Delete this record?': 'この記録を削除しますか？',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            '記録と、それが書き込んだ公開の結論は完全に削除されます。元に戻せません。',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            '完了したタスクはすべて公開です。テストしたグループとモデル、参照バンクの'
            '判定、各候補モデルのスコアが表示されます。テストした人は匿名です。'
            '記録をクリックすると詳細を表示します。',
    },
    'ru': {
        'Detection Center': 'Центр детекции',
        'Detection record': 'Запись детекции',
        'Detection records': 'Записи детекции',
        'Loading the record': 'Загрузка записи',
        'Failed to load the record': 'Не удалось загрузить запись',
        'Verdict': 'Вердикт',
        'Predicted model': 'Предсказанная модель',
        'Model family': 'Семейство модели',
        'Why this verdict': 'Почему такой вердикт',
        'This record has no scoring result yet':
            'У этой записи ещё нет результата оценки',
        'Challenges': 'Задания и ответы',
        'Delete this record': 'Удалить эту запись',
        'Record deleted': 'Запись удалена',
        'Delete this record?': 'Удалить эту запись?',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            'Запись и записанный ею публичный вывод удаляются безвозвратно. '
            'Отменить это нельзя.',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            'Каждая завершённая задача публична: какая группа и модель '
            'проверялись, что сказал банк сравнения и сколько набрал каждый '
            'кандидат. Автор теста остаётся анонимным. Нажмите на запись, '
            'чтобы открыть подробности.',
    },
    'vi': {
        'Detection Center': 'Trung tâm nhận diện',
        'Detection record': 'Bản ghi nhận diện',
        'Detection records': 'Bản ghi nhận diện',
        'Loading the record': 'Đang tải bản ghi',
        'Failed to load the record': 'Không tải được bản ghi',
        'Verdict': 'Kết luận',
        'Predicted model': 'Mô hình dự đoán',
        'Model family': 'Nhóm mô hình',
        'Why this verdict': 'Vì sao có kết luận này',
        'This record has no scoring result yet':
            'Bản ghi này chưa có kết quả chấm điểm',
        'Challenges': 'Thử thách và phản hồi',
        'Delete this record': 'Xoá bản ghi này',
        'Record deleted': 'Đã xoá bản ghi',
        'Delete this record?': 'Xoá bản ghi này?',
        'The record and the public conclusion it wrote are removed '
        'permanently. This cannot be undone.':
            'Bản ghi cùng kết luận công khai mà nó đã ghi sẽ bị xoá vĩnh viễn. '
            'Không thể hoàn tác.',
        'Every finished task is public: which group and model was tested, what '
        'the bank said and how each candidate scored. Who ran it stays '
        'private. Click a record to open its details.':
            'Mọi tác vụ đã chạy xong đều công khai: nhóm và mô hình được kiểm '
            'tra, kết luận của ngân hàng tham chiếu và điểm của từng ứng viên. '
            'Người chạy kiểm tra được ẩn danh. Bấm vào bản ghi để xem chi tiết.',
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

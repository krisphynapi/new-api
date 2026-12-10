package fingerprint

import "testing"

// 排序回归：曾经写成 ranking[a] > ranking[b]，比较的是位置而不是
// order 里的模型下标，结果等于没排序，预测会固定落在模型表首项。
func TestOrderResultsSortsByScore(t *testing.T) {
	artifact := &Artifact{ModelIds: []string{"a", "b", "c", "d"}}
	bank := &Bank{Models: []BankModel{
		{DisplayName: "A"}, {DisplayName: "B"}, {DisplayName: "C"}, {DisplayName: "D"},
	}}
	ranking := []float64{1.0, 4.5, -2.0, 3.0}
	results := orderResults(ranking, bank, artifact, nil)
	want := []string{"b", "d", "a", "c"}
	for i, id := range want {
		if results[i].Model != id {
			t.Fatalf("第 %d 位应为 %s，实际 %s", i, id, results[i].Model)
		}
	}
}

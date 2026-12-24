package corpus

import (
	"fmt"
	"math/rand/v2"
)

// Solution defines one real source code payload with a known ground-truth verdict.
type Solution struct {
	ID              string `json:"id"`
	Label           string `json:"label"`
	Category        string `json:"category"` // ac, wa, tle, mle, rte, ce, gray_zone, killer, heavy_output
	Language        string `json:"language"` // cpp, python, java
	ExpectedVerdict string `json:"expectedVerdict"`
	Code            string `json:"code"`
}

// Mix controls the percentage weights of each solution category during load generation.
type Mix struct {
	AC       int `json:"ac"`
	WA       int `json:"wa"`
	TLE      int `json:"tle"`
	MLE      int `json:"mle"`
	RTE      int `json:"rte"`
	CE       int `json:"ce"`
	GrayZone int `json:"grayZone"`
	Killer   int `json:"killer"`
}

func DefaultMix() Mix {
	return Mix{
		AC:       50,
		WA:       20,
		TLE:      8,
		MLE:      4,
		RTE:      5,
		CE:       5,
		GrayZone: 4,
		Killer:   4,
	}
}

// StandardCorpus returns the real C++/Python/Java solution set calibrated for the
// A+B / Sum-of-N lab problems (every problem reads N followed by N 64-bit ints and outputs their sum).
func StandardCorpus() []Solution {
	return []Solution{
		{
			ID:              "cpp-ac",
			Label:           "C++20 Fast AC",
			Category:        "ac",
			Language:        "cpp",
			ExpectedVerdict: "AC",
			Code: `#include <iostream>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    if (!(cin >> n)) return 0;
    long long sum = 0, x = 0;
    for (int i = 0; i < n; i++) {
        cin >> x;
        sum += x;
    }
    cout << sum << "\n";
    return 0;
}
`,
		},
		{
			ID:              "py-ac",
			Label:           "Python 3 AC",
			Category:        "ac",
			Language:        "python",
			ExpectedVerdict: "AC",
			Code: `import sys
data = sys.stdin.read().split()
if data:
    n = int(data[0])
    print(sum(int(v) for v in data[1:n+1]))
`,
		},
		{
			ID:              "java-ac",
			Label:           "Java 21 AC",
			Category:        "ac",
			Language:        "java",
			ExpectedVerdict: "AC",
			Code: `import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        String line = br.readLine();
        if (line == null) return;
        StringTokenizer st = new StringTokenizer(line);
        int n = Integer.parseInt(st.nextToken());
        long sum = 0;
        int read = 0;
        while (read < n) {
            while (!st.hasMoreTokens()) {
                line = br.readLine();
                if (line == null) break;
                st = new StringTokenizer(line);
            }
            if (line == null) break;
            sum += Long.parseLong(st.nextToken());
            read++;
        }
        System.out.println(sum);
    }
}
`,
		},
		{
			ID:              "cpp-wa",
			Label:           "C++ Off-By-One WA",
			Category:        "wa",
			Language:        "cpp",
			ExpectedVerdict: "WA",
			Code: `#include <iostream>
using namespace std;
int main() {
    int n;
    if (!(cin >> n)) return 0;
    long long sum = 0, x = 0;
    for (int i = 0; i < n; i++) { cin >> x; sum += x; }
    cout << (sum + 1) << "\n";
    return 0;
}
`,
		},
		{
			ID:              "py-wa",
			Label:           "Python Wrong Answer",
			Category:        "wa",
			Language:        "python",
			ExpectedVerdict: "WA",
			Code: `print(-999999999)
`,
		},
		{
			ID:              "cpp-tle",
			Label:           "C++ Infinite Loop TLE",
			Category:        "tle",
			Language:        "cpp",
			ExpectedVerdict: "TLE",
			Code: `#include <iostream>
using namespace std;
int main() {
    volatile unsigned long long x = 1;
    while (x > 0) { x = x * 1664525ULL + 1013904223ULL; if (x == 0) x = 1; }
    cout << x << "\n";
    return 0;
}
`,
		},
		{
			ID:              "cpp-mle",
			Label:           "C++ Memory Limit Exceeded",
			Category:        "mle",
			Language:        "cpp",
			ExpectedVerdict: "MLE",
			Code: `#include <iostream>
#include <vector>
using namespace std;
int main() {
    vector<vector<char>> blocks;
    for (int i = 0; i < 600; i++) {
        blocks.emplace_back(1024 * 1024, static_cast<char>(i));
    }
    cout << blocks.size() << "\n";
    return 0;
}
`,
		},
		{
			ID:              "cpp-rte",
			Label:           "C++ Non-Zero Exit RTE",
			Category:        "rte",
			Language:        "cpp",
			ExpectedVerdict: "RTE",
			Code: `#include <cstdlib>
int main() {
    std::abort();
    return 0;
}
`,
		},
		{
			ID:              "cpp-ce",
			Label:           "C++ Compile Error",
			Category:        "ce",
			Language:        "cpp",
			ExpectedVerdict: "CE",
			Code: `#include <iostream>
int main() { this_does_not_compile( }
`,
		},
		{
			ID:              "cpp-gray-zone",
			Label:           "C++ Gray-Zone (~0.65s on heavy case, triggers reference escalation)",
			Category:        "gray_zone",
			Language:        "cpp",
			ExpectedVerdict: "AC",
			Code: `#include <chrono>
#include <iostream>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    if (!(cin >> n)) return 0;
    long long sum = 0, x = 0;
    for (int i = 0; i < n; i++) { cin >> x; sum += x; }
    if (n >= 5000) {
        auto start = chrono::steady_clock::now();
        volatile unsigned long long spin = 1;
        while (chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - start).count() < 650) {
            spin = spin * 6364136223846793005ULL + 1ULL;
        }
        if (spin == 0) sum ^= 1;
    }
    cout << sum << "\n";
    return 0;
}
`,
		},
		{
			ID:              "cpp-killer-case",
			Label:           "C++ Fails Late Killer Case (triggers Smith's Rule reordering)",
			Category:        "killer",
			Language:        "cpp",
			ExpectedVerdict: "WA",
			Code: `#include <iostream>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int n;
    if (!(cin >> n)) return 0;
    long long sum = 0, x = 0;
    for (int i = 0; i < n; i++) { cin >> x; sum += x; }
    // Passes all small/medium cases, fails on large killer case (n >= 5000).
    if (n >= 5000) sum += 7;
    cout << sum << "\n";
    return 0;
}
`,
		},
	}
}

// PickSolution selects a real solution matching the configured mix and adds a tiny unique
// comment nonce so Arena's duplicate-submission / memoization guards execute real judging
// (unless reuseMemo is true).
func PickSolution(mix Mix, rng *rand.Rand, uniqueNonce int64, reuseMemo bool) Solution {
	all := StandardCorpus()
	byCat := make(map[string][]Solution, 8)
	for _, s := range all {
		byCat[s.Category] = append(byCat[s.Category], s)
	}

	weights := []struct {
		cat string
		w   int
	}{
		{"ac", maxInt(0, mix.AC)},
		{"wa", maxInt(0, mix.WA)},
		{"tle", maxInt(0, mix.TLE)},
		{"mle", maxInt(0, mix.MLE)},
		{"rte", maxInt(0, mix.RTE)},
		{"ce", maxInt(0, mix.CE)},
		{"gray_zone", maxInt(0, mix.GrayZone)},
		{"killer", maxInt(0, mix.Killer)},
	}
	total := 0
	for _, item := range weights {
		total += item.w
	}
	chosenCat := "ac"
	if total > 0 {
		roll := rng.IntN(total)
		acc := 0
		for _, item := range weights {
			acc += item.w
			if roll < acc {
				chosenCat = item.cat
				break
			}
		}
	}
	pool := byCat[chosenCat]
	if len(pool) == 0 {
		pool = byCat["ac"]
	}
	sol := pool[rng.IntN(len(pool))]
	if !reuseMemo && uniqueNonce > 0 {
		switch sol.Language {
		case "python":
			sol.Code = fmt.Sprintf("# lab-run-%d\n%s", uniqueNonce, sol.Code)
		default:
			sol.Code = fmt.Sprintf("// lab-run-%d\n%s", uniqueNonce, sol.Code)
		}
	}
	return sol
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

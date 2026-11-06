package main

// Latin spelling of a title for project keys: Hangul by syllable (Revised Romanization without the
// sound-change rules: 공주의 모험 → gongjuui moheom), Cyrillic by the usual table. Other scripts pass
// through and are dropped by trSlug.

import "strings"

var (
	trHangulInitial = []string{"g", "kk", "n", "d", "tt", "r", "m", "b", "pp", "s", "ss", "", "j", "jj", "ch", "k", "t", "p", "h"}
	trHangulVowel   = []string{"a", "ae", "ya", "yae", "eo", "e", "yeo", "ye", "o", "wa", "wae", "oe", "yo", "u", "wo", "we", "wi", "yu", "eu", "ui", "i"}
	trHangulFinal   = []string{"", "k", "k", "k", "n", "n", "n", "t", "l", "k", "m", "l", "l", "l", "p", "l", "m", "p", "p", "t", "t", "ng", "t", "t", "k", "t", "p", "t"}
	trCyrillic      = map[rune]string{
		'а': "a", 'б': "b", 'в': "v", 'г': "g", 'д': "d", 'е': "e", 'ё': "e", 'ж': "zh", 'з': "z", 'и': "i", 'й': "y",
		'к': "k", 'л': "l", 'м': "m", 'н': "n", 'о': "o", 'п': "p", 'р': "r", 'с': "s", 'т': "t", 'у': "u", 'ф': "f",
		'х': "kh", 'ц': "ts", 'ч': "ch", 'ш': "sh", 'щ': "shch", 'ъ': "", 'ы': "y", 'ь': "", 'э': "e", 'ю': "yu", 'я': "ya",
		'є': "ye", 'і': "i", 'ї': "yi", 'ґ': "g",
	}
)

func trTranslit(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		switch {
		case r >= 0xAC00 && r <= 0xD7A3:
			n := int(r - 0xAC00)
			b.WriteString(trHangulInitial[n/588] + trHangulVowel[n%588/28] + trHangulFinal[n%28])
		case trCyrillic[r] != "" || r == 'ъ' || r == 'ь':
			b.WriteString(trCyrillic[r])
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

import {
  BookOpen,
  Calculator,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FlaskConical,
  Globe2,
  GraduationCap,
  Languages,
  Loader2,
  LogIn,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { apiFetch, isGasRuntime } from '../utils/gasTransport';

type SubjectId = 'math' | 'english' | 'japanese' | 'science' | 'social';

interface QuizQuestion {
  id: string;
  grade: '中1' | '中2' | '中3';
  prompt: string;
  choices: string[];
  answerIndex: number;
  explanation: string;
}

interface StudyTerm {
  id: string;
  grade: '中1' | '中2' | '中3';
  term: string;
  answer: string;
  note: string;
}

interface SubjectData {
  id: SubjectId;
  name: string;
  shortName: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  summary: string;
  terms: StudyTerm[];
  questions: QuizQuestion[];
}

const SUBJECTS: SubjectData[] = [
  {
    id: 'math',
    name: '数学',
    shortName: '数',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-700',
    accentBorder: 'border-blue-200',
    summary: '正負の数・文字式・方程式・関数・図形の証明と三平方の定理まで重要単元を整理できます。',
    terms: [
      { id: 'm1', grade: '中1', term: '反比例の一般式', answer: 'y = a / x（aは比例定数）', note: 'x と y の積 xy が常に一定の値 a になる関係。グラフは双曲線。' },
      { id: 'm2', grade: '中1', term: 'おうぎ形の弧の長さ', answer: 'l = 2πr × (中心角 / 360)', note: '円周 2πr に中心角の割合を掛ける。面積は πr² × (中心角 / 360)。' },
      { id: 'm3', grade: '中2', term: '一次関数の一般式', answer: 'y = ax + b', note: 'a は傾き（変化の割合）、b は切片（x=0のときのyの値）。' },
      { id: 'm4', grade: '中2', term: '三角形の内角と外角', answer: '1つの外角 = 隣り合わない2つの内角の和', note: '多角形の外角の和はどんな多角形でも常に 360°。' },
      { id: 'm5', grade: '中3', term: '二次方程式の解の公式', answer: 'x = (-b ± √(b² - 4ac)) / 2a', note: 'ax² + bx + c = 0 (a ≠ 0) のとき必ず使える公式。' },
      { id: 'm6', grade: '中3', term: '三平方の定理', answer: 'a² + b² = c²（cは斜辺）', note: '直角三角形の直角をはさむ2辺を a, b、斜辺を c とする。' },
    ],
    questions: [
      {
        id: 'mq1',
        grade: '中1',
        prompt: '方程式 3x - 7 = 2x + 5 の解 x はどれか。',
        choices: ['x = -2', 'x = 2', 'x = 12', 'x = -12'],
        answerIndex: 2,
        explanation: '2x を左辺へ、-7 を右辺へ移項すると 3x - 2x = 5 + 7 より x = 12 になります。',
      },
      {
        id: 'mq2',
        grade: '中2',
        prompt: '一次関数 y = -2x + 5 について、x の値が 1 から 4 まで増加するときの y の増加量はどれか。',
        choices: ['-6', '-3', '3', '6'],
        answerIndex: 0,
        explanation: '変化の割合は -2。x の増加量は 4 - 1 = 3 なので、y の増加量は (-2) × 3 = -6 です。',
      },
      {
        id: 'mq3',
        grade: '中2',
        prompt: '正八角形の1つの外角の大きさは何度か。',
        choices: ['36°', '45°', '60°', '135°'],
        answerIndex: 1,
        explanation: '多角形の外角の和は常に 360° です。正八角形なので 360° ÷ 8 = 45° となります。',
      },
      {
        id: 'mq4',
        grade: '中3',
        prompt: '二次方程式 x² - 5x + 6 = 0 の解はどれか。',
        choices: ['x = -2, -3', 'x = 2, 3', 'x = 1, 6', 'x = -1, 6'],
        answerIndex: 1,
        explanation: '左辺を因数分解すると (x - 2)(x - 3) = 0 となるため、解は x = 2, 3 です。',
      },
      {
        id: 'mq5',
        grade: '中3',
        prompt: '直角三角形で、直角をはさむ2辺が 5cm と 12cm のとき、斜辺の長さは何cmか。',
        choices: ['13cm', '14cm', '15cm', '17cm'],
        answerIndex: 0,
        explanation: '三平方の定理より c² = 5² + 12² = 25 + 144 = 169 = 13² なので 13cm です。',
      },
      {
        id: 'mq6',
        grade: '中1',
        prompt: '(-3)² - (-2) × 5 を計算した結果はどれか。',
        choices: ['-1', '1', '19', '-19'],
        answerIndex: 2,
        explanation: '(-3)² = 9、(-2) × 5 = -10 なので、9 - (-10) = 9 + 10 = 19 です。',
      },
      {
        id: 'mq7',
        grade: '中1',
        prompt: '1個 a円のりんごを3個と、1個 b円のみかんを5個買って 1000円を出したときのおつりを表す式はどれか。',
        choices: ['1000 - 3a + 5b', '1000 - (3a + 5b)', '3a + 5b - 1000', '1000 - 8(a + b)'],
        answerIndex: 1,
        explanation: '合計代金 (3a + 5b) 円を 1000円から引くため、かっこを付けて 1000 - (3a + 5b) となります。',
      },
      {
        id: 'mq8',
        grade: '中1',
        prompt: 'y は x に反比例し、x = 3 のとき y = -4 である。x = -6 のときの y の値はどれか。',
        choices: ['-2', '2', '8', '-8'],
        answerIndex: 1,
        explanation: '比例定数 a = xy = 3 × (-4) = -12。よって y = -12 / x に x = -6 を代入すると y = 2 です。',
      },
      {
        id: 'mq9',
        grade: '中1',
        prompt: '半径 6cm、中心角 120° のおうぎ形の面積は何 cm² か。',
        choices: ['4π cm²', '6π cm²', '12π cm²', '36π cm²'],
        answerIndex: 2,
        explanation: 'π × 6² × (120 / 360) = 36π × (1 / 3) = 12π cm² です。',
      },
      {
        id: 'mq10',
        grade: '中2',
        prompt: '連立方程式 2x + y = 7、x - y = 2 の解 (x, y) はどれか。',
        choices: ['(2, 3)', '(3, 1)', '(4, -1)', '(1, 5)'],
        answerIndex: 1,
        explanation: '2式を足すと 3x = 9 より x = 3。x - y = 2 に代入すると y = 1 になります。',
      },
      {
        id: 'mq11',
        grade: '中2',
        prompt: '2点 (1, 3) と (3, 7) を通る直線の式はどれか。',
        choices: ['y = 2x + 1', 'y = 2x + 3', 'y = 4x - 1', 'y = x + 2'],
        answerIndex: 0,
        explanation: '傾きは (7 - 3) / (3 - 1) = 2。y = 2x + b に (1, 3) を代入すると b = 1 なので y = 2x + 1 です。',
      },
      {
        id: 'mq12',
        grade: '中2',
        prompt: '大小2つのさいころを同時に1回投げるとき、出る目の和が 7 になる確率はどれか。',
        choices: ['1/12', '1/9', '1/6', '5/36'],
        answerIndex: 2,
        explanation: '全36通りのうち和が7になるのは (1,6),(2,5),(3,4),(4,3),(5,2),(6,1) の6通りなので 6/36 = 1/6 です。',
      },
      {
        id: 'mq13',
        grade: '中3',
        prompt: '(x + 4)(x - 7) を展開した式はどれか。',
        choices: ['x² + 3x - 28', 'x² - 3x - 28', 'x² - 11x - 28', 'x² - 3x + 28'],
        answerIndex: 1,
        explanation: '4 + (-7) = -3、4 × (-7) = -28 なので x² - 3x - 28 となります。',
      },
      {
        id: 'mq14',
        grade: '中3',
        prompt: '√18 + √32 を簡単にするとどうなるか。',
        choices: ['5√2', '7√2', '√50', '12√2'],
        answerIndex: 1,
        explanation: '√18 = 3√2、√32 = 4√2 なので、3√2 + 4√2 = 7√2 です。',
      },
      {
        id: 'mq15',
        grade: '中3',
        prompt: '関数 y = 2x² について、x の値が 1 から 3 まで増加するときの変化の割合はどれか。',
        choices: ['4', '6', '8', '16'],
        answerIndex: 2,
        explanation: 'y = ax² の変化の割合は a(p + q) で求められ、2 × (1 + 3) = 8 です。',
      },
    ],
  },
  {
    id: 'english',
    name: '英語',
    shortName: '英',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-700',
    accentBorder: 'border-emerald-200',
    summary: '重要文法（be動詞・時制・助動詞・不定詞・動名詞・現在完了・関係代名詞）を確認できます。',
    terms: [
      { id: 'e1', grade: '中1', term: '現在進行形の形', answer: 'be動詞 + 動詞のing形', note: '「〜しているところだ」を表す。疑問文は be動詞を前に出す。' },
      { id: 'e2', grade: '中1', term: '三人称単数現在の s', answer: '主語が I / You 以外の単数で現在の文', note: '動詞の語尾に s または es を付け、疑問文・否定文は does / does not を使う。' },
      { id: 'e3', grade: '中2', term: '不定詞の3用法', answer: '名詞的（〜こと）/ 形容詞的（〜ための）/ 副詞的（〜ために）', note: 'to + 動詞の原形。文の中での働きで見分ける。' },
      { id: 'e4', grade: '中2', term: '比較級と最上級', answer: '-er than ... / the -est (in/of ...)', note: '長い単語は more ... / the most ... を使う。' },
      { id: 'e5', grade: '中3', term: '現在完了形の基本', answer: 'have / has + 過去分詞', note: '継続（ずっと〜）、経験（〜したことがある）、完了（〜したところ）の3意味。' },
      { id: 'e6', grade: '中3', term: '受け身（受動態）', answer: 'be動詞 + 過去分詞 (+ by ...)', note: '「〜される」を表す。時制に応じて be動詞を変化させる。' },
    ],
    questions: [
      {
        id: 'eq1',
        grade: '中1',
        prompt: '次の文の (   ) に入る最も適切な語を選びなさい。\nKen (   ) soccer every Sunday.',
        choices: ['play', 'plays', 'playing', 'played'],
        answerIndex: 1,
        explanation: '主語 Ken は三人称単数で、every Sunday（毎週日曜日）から現在の習慣を表すため plays を選びます。',
      },
      {
        id: 'eq2',
        grade: '中2',
        prompt: '「私は英語を勉強するために図書館へ行きました。」に合う表現はどれか。\nI went to the library (   ) English.',
        choices: ['study', 'studying', 'to study', 'studied'],
        answerIndex: 2,
        explanation: '「〜するために」という目的を表す不定詞の副詞的用法（to + 動詞の原形）を使います。',
      },
      {
        id: 'eq3',
        grade: '中2',
        prompt: '「あなたは明日、忙しくなりますか。」の疑問文として正しいものはどれか。',
        choices: [
          'Are you busy tomorrow?',
          'Do you be busy tomorrow?',
          'Will you be busy tomorrow?',
          'Were you busy tomorrow?',
        ],
        answerIndex: 2,
        explanation: '未来の文では助動詞 will の後ろに動詞の原形 be を続けます。',
      },
      {
        id: 'eq4',
        grade: '中3',
        prompt: '「私は3年間ずっと京都に住んでいます。」の文として正しいものはどれか。',
        choices: [
          'I have lived in Kyoto for three years.',
          'I am living in Kyoto since three years.',
          'I lived in Kyoto for three years ago.',
          'I have living in Kyoto for three years.',
        ],
        answerIndex: 0,
        explanation: '現在完了形の継続用法（have + 過去分詞）と期間を表す for + 数値を使います。',
      },
      {
        id: 'eq5',
        grade: '中3',
        prompt: '「この部屋は毎日掃除されます。」を表す受動態の文で空欄に入るのはどれか。\nThis room is (   ) every day.',
        choices: ['clean', 'cleaning', 'cleans', 'cleaned'],
        answerIndex: 3,
        explanation: '受動態は「be動詞 + 過去分詞」なので cleaned を選びます。',
      },
      {
        id: 'eq6',
        grade: '中1',
        prompt: '次の対話文の (   ) に入る最も適切な語を選びなさい。\nA: "(   ) is your birthday?"\nB: "It\'s July 10."',
        choices: ['Where', 'Who', 'When', 'What'],
        answerIndex: 2,
        explanation: '「7月10日です」と時期を答えているので、時をたずねる疑問詞 When（いつ）を入れます。',
      },
      {
        id: 'eq7',
        grade: '中1',
        prompt: '「彼らは今、公園で走っています。」を表す現在進行形の文として正しいものはどれか。',
        choices: [
          'They run in the park now.',
          'They are run in the park now.',
          'They are running in the park now.',
          'They running in the park now.',
        ],
        answerIndex: 2,
        explanation: '現在進行形は「be動詞 + 動詞のing形」です。run のing形は n を重ねて running になります。',
      },
      {
        id: 'eq8',
        grade: '中1',
        prompt: '「彼女は昨日、大阪へ行きませんでした。」の過去否定文として正しいものはどれか。',
        choices: [
          'She does not go to Osaka yesterday.',
          'She did not went to Osaka yesterday.',
          'She did not go to Osaka yesterday.',
          'She was not go to Osaka yesterday.',
        ],
        answerIndex: 2,
        explanation: '一般動詞の過去形の否定文は「did not + 動詞の原形」を使います。',
      },
      {
        id: 'eq9',
        grade: '中1',
        prompt: '「そこに生徒は何人かいますか。」とたずねる疑問文として正しいものはどれか。',
        choices: [
          'Is there some students there?',
          'Are there some students there?',
          'Is there any students there?',
          'Are there any students there?',
        ],
        answerIndex: 3,
        explanation: '複数名詞 students なので Are there ... を使い、疑問文では some ではなく any を使います。',
      },
      {
        id: 'eq10',
        grade: '中2',
        prompt: '「私はピアノを弾くことを楽しみました。」に合う表現はどれか。\nI enjoyed (   ) the piano.',
        choices: ['play', 'to play', 'playing', 'played'],
        answerIndex: 2,
        explanation: 'enjoy は後ろに動名詞（動詞のing形）のみをとる動詞です。',
      },
      {
        id: 'eq11',
        grade: '中2',
        prompt: '「東京は横浜よりも大きいです。」を表す比較級の文はどれか。\nTokyo is (   ) than Yokohama.',
        choices: ['large', 'larger', 'largest', 'more large'],
        answerIndex: 1,
        explanation: '短い形容詞 large の比較級は語尾に r を付けて larger にします。',
      },
      {
        id: 'eq12',
        grade: '中2',
        prompt: '「もし雨が降れば、私たちは家にいます。」の (   ) に入る接続詞はどれか。\n(   ) it rains, we will stay at home.',
        choices: ['Because', 'That', 'If', 'Before'],
        answerIndex: 2,
        explanation: '「もし〜ならば」という条件を表す接続詞 If を使います。条件節の中は未来のことでも現在形になります。',
      },
      {
        id: 'eq13',
        grade: '中3',
        prompt: '「私には東京に住んでいる叔父がいます。」の (   ) に入る関係代名詞はどれか。\nI have an uncle (   ) lives in Tokyo.',
        choices: ['which', 'who', 'whom', 'what'],
        answerIndex: 1,
        explanation: '先行詞 an uncle が人で、後ろの節の主語の働きをするため主格の関係代名詞 who を使います。',
      },
      {
        id: 'eq14',
        grade: '中3',
        prompt: '「昨日私が買った本はとてもおもしろいです。」を表す文で空欄に入るのはどれか。\nThe book (   ) I bought yesterday is very interesting.',
        choices: ['who', 'whose', 'which', 'where'],
        answerIndex: 2,
        explanation: '先行詞 The book がモノなので、目的格の関係代名詞 which（または that）を入れます。',
      },
      {
        id: 'eq15',
        grade: '中3',
        prompt: '「この問題を解くことは私にとって難しいです。」を It ... for 〜 to ... で表すとどうなるか。\nIt is difficult (   ) solve this problem.',
        choices: ['to me for', 'of me to', 'for me to', 'with me to'],
        answerIndex: 2,
        explanation: '「〜にとって…することは〜だ」は「It is + 形容詞 + for + 人（目的格） + to + 動詞の原形」の形をとります。',
      },
    ],
  },
  {
    id: 'japanese',
    name: '国語',
    shortName: '国',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
    accentBorder: 'border-amber-200',
    summary: '口語文法・敬語・古文の歴史的仮名遣い・漢文の返り点・表現技法をまとめて確認できます。',
    terms: [
      { id: 'j1', grade: '中1', term: '活用のない自立語', answer: '名詞・副詞・連体詞・接続詞・感動詞', note: '主語になるのが名詞、用言を修飾するのが副詞、体言を修飾するのが連体詞。' },
      { id: 'j2', grade: '中1', term: '文の成分（5種類）', answer: '主語・述語・修飾語・接続語・独立語', note: '述語は文末にあり、まず述語を見つけてから主語を探すと整理しやすい。' },
      { id: 'j3', grade: '中2', term: '敬語の3分類', answer: '尊敬語・謙譲語・丁寧語', note: '動作の相手を高めるのが尊敬語、自分がへりくだるのが謙譲語。' },
      { id: 'j4', grade: '中2', term: '歴史的仮名遣いの法則', answer: '語中・語尾のハ行はワ行で読む', note: '例：「てふてふ」→「ちょうちょう」、「思ふ」→「おもう」。' },
      { id: 'j5', grade: '中3', term: '漢文のレ点と一二点', answer: 'レ点はすぐ下から1字戻る / 一二点は二から一へ戻る', note: 'レ点と一二点の両方がある場合は、下から順に追う。' },
      { id: 'j6', grade: '中3', term: '俳句・短歌の表現技法', answer: '体言止め・倒置法・擬人法・比喩（直喩/暗喩）', note: '俳句は五・七・五で季語を含むのが基本（無季俳句を除く）。' },
    ],
    questions: [
      {
        id: 'jq1',
        grade: '中1',
        prompt: '次の文のうち、副詞が含まれているものはどれか。',
        choices: [
          '静かな森を歩く。',
          '大きな犬が走る。',
          'とても美しい花が咲いた。',
          'あの山は高い。',
        ],
        answerIndex: 2,
        explanation: '「とても」は下の「美しい（形容詞＝用言）」を修飾しているため副詞です。',
      },
      {
        id: 'jq2',
        grade: '中2',
        prompt: '「先生がおっしゃいました。」の下線部「おっしゃる」はどの敬語か。',
        choices: ['尊敬語', '謙譲語', '丁寧語', '美化語'],
        answerIndex: 0,
        explanation: '動作の主体である先生を高めているため「言う」の尊敬語です。（謙譲語は「申す」）',
      },
      {
        id: 'jq3',
        grade: '中2',
        prompt: '歴史的仮名遣い「けふ（今日）」の現代仮名遣いとして正しいものはどれか。',
        choices: ['けう', 'きょう', 'けお', 'きゅう'],
        answerIndex: 1,
        explanation: '語尾の「ふ」→「う」、「けう」は拗音「きょう」と発音します。',
      },
      {
        id: 'jq4',
        grade: '中3',
        prompt: '「古池や 蛙飛びこむ 水の音」で使われている主な表現技法はどれか。',
        choices: ['倒置法', '体言止め', '反語', '対句'],
        answerIndex: 1,
        explanation: '句末が名詞「音（体言）」で終わっているため体言止めです。',
      },
      {
        id: 'jq5',
        grade: '中1',
        prompt: '次のうち、「連体詞」に分類される語だけで組まれたものはどれか。',
        choices: ['美しい・静かだ', 'とても・少し', 'あらゆる・大きな・この', 'しかし・そして'],
        answerIndex: 2,
        explanation: '活用がなく名詞（体言）だけを修飾する語が連体詞です。「あらゆる」「大きな」「この」が該当します。',
      },
      {
        id: 'jq6',
        grade: '中1',
        prompt: '「夕焼けが空を赤く染める。」の文で、主語になっている文節はどれか。',
        choices: ['夕焼けが', '空を', '赤く', '染める'],
        answerIndex: 0,
        explanation: '「何が〜する（どうする）」にあたる「夕焼けが」が主語、「染める」が述語です。',
      },
      {
        id: 'jq7',
        grade: '中1',
        prompt: '二字熟語の構成として、「同じような意味の漢字を重ねたもの（例：岩石）」と同じ構成はどれか。',
        choices: ['登山', '長短', '温暖', '読書'],
        answerIndex: 2,
        explanation: '「温」と「暖」はどちらも「あたたかい」という似た意味の漢字を重ねた熟語です。',
      },
      {
        id: 'jq8',
        grade: '中1',
        prompt: '「花々が楽しそうに笑っている」のように、人間でないものを人間にたとえて表現する技法はどれか。',
        choices: ['直喩', '倒置法', '擬人法', '反復法'],
        answerIndex: 2,
        explanation: '人間以外のものを人間の動作や感情で表す比喩を擬人法といいます。',
      },
      {
        id: 'jq9',
        grade: '中2',
        prompt: '「先生のお宅に伺う。」の下線部「伺う」はどの敬語か。',
        choices: ['尊敬語', '謙譲語', '丁寧語', '美化語'],
        answerIndex: 1,
        explanation: '自分の行動（行く・訪問する）をへりくだって相手（先生）を高める「謙譲語」です。',
      },
      {
        id: 'jq10',
        grade: '中2',
        prompt: '五段活用の動詞「書く」の未然形（「ない」に続く形）はどれか。',
        choices: ['書か', '書き', '書け', '書こ'],
        answerIndex: 0,
        explanation: '「書か＋ない」のように、打消しの助動詞「ない」に続く形「書か」が未然形です（推量「う」に続くのは「書こ」）。',
      },
      {
        id: 'jq11',
        grade: '中2',
        prompt: '随筆『枕草子』の作者として正しい人物は誰か。',
        choices: ['紫式部', '清少納言', '吉田兼好', '鴨長明'],
        answerIndex: 1,
        explanation: '『枕草子』は平安時代に清少納言によって書かれた日本三大随筆のひとつです。',
      },
      {
        id: 'jq12',
        grade: '中3',
        prompt: '漢文の返り点で、すぐ下の1字から上の字へ戻って読むときに付けるものはどれか。',
        choices: ['一二点', '上下点', 'レ点', '甲乙点'],
        answerIndex: 2,
        explanation: 'レ点は直下の1字を読んでからすぐ上の1字に返る際に使う返り点です。',
      },
      {
        id: 'jq13',
        grade: '中3',
        prompt: '「夏草や 兵どもが 夢の跡」を詠んだ『おくのほそ道』の作者は誰か。',
        choices: ['与謝蕪村', '小林一茶', '松尾芭蕉', '正岡子規'],
        answerIndex: 2,
        explanation: '江戸時代の俳人・松尾芭蕉が奥州平泉を訪れた際に詠んだ有名な俳句です。',
      },
      {
        id: 'jq14',
        grade: '中3',
        prompt: '次のうち、動詞の活用に「促音便（っ）」が含まれているものはどれか。',
        choices: ['書い・た', '読ん・だ', '立っ・た', '見・た'],
        answerIndex: 2,
        explanation: '「立ち＋た」が「立っ・た」と変化するのは促音便です（書いた＝イ音便、読んだ＝撥音便）。',
      },
      {
        id: 'jq15',
        grade: '中3',
        prompt: '古語「をかし」が持つ主な意味として最も適切なものはどれか。',
        choices: ['かわいそうだ', '趣がある・おもしろい', '恐ろしい', 'みすぼらしい'],
        answerIndex: 1,
        explanation: '「をかし」は『枕草子』で多用される言葉で、「趣がある・風情がある・興味深い」などを表します。',
      },
    ],
  },
  {
    id: 'science',
    name: '理科',
    shortName: '理',
    accentBg: 'bg-violet-50',
    accentText: 'text-violet-700',
    accentBorder: 'border-violet-200',
    summary: '物質・気体・光と音・電流（オームの法則）・化学反応式・生物の細胞・天体まで網羅します。',
    terms: [
      { id: 'sc1', grade: '中1', term: '密度を求める公式', answer: '密度 (g/cm³) = 質量 (g) ÷ 体積 (cm³)', note: '物質の種類によって固有の値をもつ。水の密度は約 1.00 g/cm³。' },
      { id: 'sc2', grade: '中1', term: '地震の P波 と S波', answer: 'P波：速い（初期微動）/ S波：遅い（主要動）', note: '到着時刻の差が「初期微動継続時間」で、震源距離に比例する。' },
      { id: 'sc3', grade: '中2', term: 'オームの法則', answer: '電圧 (V) = 電流 (A) × 抵抗 (Ω)', note: '直列回路は電流一定、並列回路は電圧一定になる。' },
      { id: 'sc4', grade: '中2', term: '質量保存の法則', answer: '化学変化の前後で物質全体の質量は変わらない', note: '気体が発生する場合も、発生した気体を含めた全体の質量は一定。' },
      { id: 'sc5', grade: '中3', term: '仕事と仕事率の単位', answer: '仕事：J（ジュール） = N × m / 仕事率：W（ワット） = J ÷ s', note: '動滑車を使うと力は半分になるが、ひく距離が2倍になるため仕事の大きさは同じ。' },
      { id: 'sc6', grade: '中3', term: '金星の見え方（内惑星）', answer: '明けの明星（東の空）/ よいの明星（西の空）', note: '地球より内側を公転するため、真夜中に見えることはない。' },
    ],
    questions: [
      {
        id: 'sq1',
        grade: '中1',
        prompt: '質量 54g、体積 20cm³ の金属の密度は何 g/cm³ か。',
        choices: ['0.37 g/cm³', '2.7 g/cm³', '3.7 g/cm³', '7.4 g/cm³'],
        answerIndex: 1,
        explanation: '密度 = 質量 ÷ 体積 = 54 ÷ 20 = 2.7 g/cm³（アルミニウムの密度）です。',
      },
      {
        id: 'sq2',
        grade: '中2',
        prompt: '抵抗 15Ω の電熱線に 6V の電圧を加えたとき、流れる電流は何Aか。',
        choices: ['0.25 A', '0.4 A', '2.5 A', '90 A'],
        answerIndex: 1,
        explanation: 'オームの法則より 電流 = 電圧 ÷ 抵抗 = 6 ÷ 15 = 0.4 A です。',
      },
      {
        id: 'sq3',
        grade: '中2',
        prompt: 'ヒトの血液中で、酸素を全身の細胞へ運ぶ働きをもつ成分はどれか。',
        choices: ['白血球', '血小板', '赤血球', '血しょう'],
        answerIndex: 2,
        explanation: '赤血球に含まれるヘモグロビンが酸素と結びついて全身へ運びます。',
      },
      {
        id: 'sq4',
        grade: '中3',
        prompt: 'ある星が午後9時に南の空に見えた。1か月後の同じ時刻にはどの方角に見えるか。',
        choices: ['東寄り', '西寄り', '同じ南', '天頂'],
        answerIndex: 1,
        explanation: '地球の公転による年周運動のため、同じ時刻の星は1か月あたり約30°ずつ西へ動いて見えます。',
      },
      {
        id: 'sq5',
        grade: '中1',
        prompt: '空気より密度が大きく、水に少し溶ける性質をもつ二酸化炭素を主に集める方法として適しているものはどれか。',
        choices: ['水上置換法', '上方置換法', '下方置換法', '蒸留'],
        answerIndex: 2,
        explanation: '水に溶けやすく空気より重い気体は下方置換法で集めます（純粋な二酸化炭素を得たいときは水上置換法も使われます）。',
      },
      {
        id: 'sq6',
        grade: '中1',
        prompt: '凸レンズの焦点距離の2倍の位置にろうそくを置いたとき、反対側のスクリーンにできる実像の大きさはどうなるか。',
        choices: ['物体より小さい', '物体と同じ大きさ', '物体より大きい', '実像はできない'],
        answerIndex: 1,
        explanation: '焦点距離のちょうど2倍の位置に物体を置くと、同じ2倍の位置に同じ大きさの倒立実像ができます。',
      },
      {
        id: 'sq7',
        grade: '中1',
        prompt: '地震が発生したとき、はじめに到着する小さなゆれ（初期微動）を起こす波はどれか。',
        choices: ['P波', 'S波', '表面波', '電磁波'],
        answerIndex: 0,
        explanation: '速く伝わるP波が初期微動を、遅れて伝わるS波が大きなゆれ（主要動）を引き起こします。',
      },
      {
        id: 'sq8',
        grade: '中1',
        prompt: '被子植物のうち、根がひげ根、葉脈が平行脈、茎の維管束が散らばっている仲間はどれか。',
        choices: ['双子葉類', '単子葉類', '裸子植物', 'シダ植物'],
        answerIndex: 1,
        explanation: 'イネやユリなどの単子葉類は、子葉が1枚・平行脈・ひげ根という特徴をもちます。',
      },
      {
        id: 'sq9',
        grade: '中2',
        prompt: '20Ω と 30Ω の抵抗を直列につないだときの全体の抵抗は何Ωか。',
        choices: ['10 Ω', '12 Ω', '25 Ω', '50 Ω'],
        answerIndex: 3,
        explanation: '直列回路の全体の抵抗は各抵抗の和になるため、20 + 30 = 50 Ω です。',
      },
      {
        id: 'sq10',
        grade: '中2',
        prompt: '炭酸水素ナトリウムを加熱して分解したときに発生する気体はどれか。',
        choices: ['酸素', '水素', '二酸化炭素', 'アンモニア'],
        answerIndex: 2,
        explanation: '炭酸水素ナトリウムを加熱すると、炭酸ナトリウム（固体）・水・二酸化炭素（気体）の3つに分解されます。',
      },
      {
        id: 'sq11',
        grade: '中2',
        prompt: '日本付近で、夏に南東から吹く季節風をもたらし、高温多湿な気候をつくる気団はどれか。',
        choices: ['シベリア気団', 'オホーツク海気団', '小笠原気団', '揚子江気団'],
        answerIndex: 2,
        explanation: '日本の南東の海上にある小笠原気団は高温・多湿で、夏に張り出して南東の季節風をもたらします。',
      },
      {
        id: 'sq12',
        grade: '中3',
        prompt: '塩酸と水酸化ナトリウム水溶液が反応して、互いの性質を打ち消し合い、塩と水ができる変化を何というか。',
        choices: ['電気分解', '中和', '酸化', '還元'],
        answerIndex: 1,
        explanation: '酸性の水素イオン（H⁺）とアルカリ性の水酸化物イオン（OH⁻）が結びついて水になる反応が中和です。',
      },
      {
        id: 'sq13',
        grade: '中3',
        prompt: '質量 2kg の物体を真上に 3m ゆっくり持ち上げたときの仕事の大きさは何Jか。（100g に働く重力を 1N とする）',
        choices: ['6 J', '20 J', '60 J', '600 J'],
        answerIndex: 2,
        explanation: '2kg の物体にかかる重力は 20N。仕事 = 力 × 距離 = 20N × 3m = 60J です。',
      },
      {
        id: 'sq14',
        grade: '中3',
        prompt: '生殖細胞（卵や精子など）がつくられるときに行われ、染色体の数が半分になる細胞分裂はどれか。',
        choices: ['体細胞分裂', '減数分裂', '出芽', '栄養生殖'],
        answerIndex: 1,
        explanation: '受精しても染色体の数が増えないように、生殖細胞をつくるときは染色体を半減させる減数分裂が行われます。',
      },
      {
        id: 'sq15',
        grade: '中3',
        prompt: '真夜中（午前0時ごろ）に真南の空に見える月の形はどれか。',
        choices: ['新月', '上弦の月', '満月', '下弦の月'],
        answerIndex: 2,
        explanation: '太陽と反対側にある満月は、夕方ごろ東から昇り、真夜中に南中して、明け方に西へ沈みます。',
      },
    ],
  },
  {
    id: 'social',
    name: '社会',
    shortName: '社',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-700',
    accentBorder: 'border-indigo-200',
    summary: '世界・日本の地理、日本史の重要年代と時代区分、公民の憲法・三権分立を整理できます。',
    terms: [
      { id: 'so1', grade: '中1', term: '日本の本初子午線と標準時子午線', answer: '東経135度（兵庫県明石市などを通る）', note: '世界標準時（経度0度・ロンドン）との時差はちょうど +9時間。' },
      { id: 'so2', grade: '中1', term: '扇状地と三角州の違い', answer: '扇状地（山麓・水はけ良い果樹園）/ 三角州（河口・水田）', note: '川が山地から平地へ出る場所が扇状地、海へ注ぐ場所が三角州。' },
      { id: 'so3', grade: '中2', term: '大化の改新（645年）', answer: '中大兄皇子・中臣鎌足による公地公民制への改革', note: '蘇我氏を倒し、唐の制度にならった律令国家の基礎をつくった。' },
      { id: 'so4', grade: '中2', term: '明治維新の三大改革', answer: '学制（1872年）・徴兵令（1873年）・地租改正（1873年）', note: '富国強兵・殖産興業・文明開化が進められた。' },
      { id: 'so5', grade: '中3', term: '日本国憲法の三大原則', answer: '国民主権・基本的人権の尊重・平和主義', note: '1946年11月3日公布、1947年5月3日施行。' },
      { id: 'so6', grade: '中3', term: '日本の三権分立', answer: '国会（立法権）・内閣（行政権）・裁判所（司法権）', note: '権力の集中を防ぎ、お互いに抑制と均衡（チェック＆バランス）を保つ仕組み。' },
    ],
    questions: [
      {
        id: 'soq1',
        grade: '中1',
        prompt: '日本の標準時子午線（東経135度）とイギリスのロンドン（経度0度）の時差は何時間か。',
        choices: ['6時間', '8時間', '9時間', '12時間'],
        answerIndex: 2,
        explanation: '経度15度につき1時間の時差があるため、135 ÷ 15 = 9時間（日本が9時間進んでいる）となります。',
      },
      {
        id: 'soq2',
        grade: '中2',
        prompt: '1192年（または1185年）に鎌倉幕府を開き、武家政治を始めた人物は誰か。',
        choices: ['平清盛', '源頼朝', '足利尊氏', '織田信長'],
        answerIndex: 1,
        explanation: '源頼朝が守護・地頭を置いて全国を支配し、1192年に征夷大将軍に任じられました。',
      },
      {
        id: 'soq3',
        grade: '中2',
        prompt: '江戸幕府の第3代将軍・徳川家光が定めた、大名に1年おきに江戸と領地を往復させた制度はどれか。',
        choices: ['楽市・楽座', '太閤検地', '参勤交代', '五人組'],
        answerIndex: 2,
        explanation: '参勤交代により大名の財力を消耗させ、幕府への反抗を防ぎました。',
      },
      {
        id: 'soq4',
        grade: '中3',
        prompt: '「国権の最高機関」であり、国の唯一の立法機関と憲法で定められているものはどれか。',
        choices: ['内閣', '最高裁判所', '国会', '会計検査院'],
        answerIndex: 2,
        explanation: '日本国憲法第41条で「国会は、国権の最高機関であつて、国の唯一の立法機関である」と定められています。',
      },
      {
        id: 'soq5',
        grade: '中1',
        prompt: '世界の海洋のうち、面積が最も大きいものはどれか。',
        choices: ['大西洋', 'インド洋', '太平洋', '北極海'],
        answerIndex: 2,
        explanation: '太平洋は地球の表面積のおよそ3分の1を占める最大の海洋です。',
      },
      {
        id: 'soq6',
        grade: '中1',
        prompt: '冬は温暖で降水量が多く、夏は高温で乾燥する特徴をもち、オリーブやブドウの栽培が盛んな気候区分はどれか。',
        choices: ['西岸海洋性気候', '地中海性気候', '熱帯雨林気候', 'ツンドラ気候'],
        answerIndex: 1,
        explanation: 'イタリアやギリシャなど地中海沿岸にみられる地中海性気候の特徴です。',
      },
      {
        id: 'soq7',
        grade: '中1',
        prompt: '日本の都道府県の中で、面積が最も大きいのはどれか。',
        choices: ['岩手県', '福島県', '北海道', '長野県'],
        answerIndex: 2,
        explanation: '北海道が約83,400km²で日本最大、2位は岩手県です。',
      },
      {
        id: 'soq8',
        grade: '中1',
        prompt: '645年に中大兄皇子と中臣鎌足が蘇我氏を倒して始めた政治改革を何というか。',
        choices: ['壬申の乱', '大化の改新', '承久の乱', '建武の新政'],
        answerIndex: 1,
        explanation: '645年に蘇我入鹿らを倒した乙巳の変に続いて行われた、公地公民制を中心とする大化の改新です。',
      },
      {
        id: 'soq9',
        grade: '中2',
        prompt: '戦国時代に織田信長らが商工業の自由な発展を促すために行った政策はどれか。',
        choices: ['徳政令', '楽市・楽座', '太閤検地', '株仲間'],
        answerIndex: 1,
        explanation: '市場税を免除し、従来の商工業者の同業組合である「座」の特権を廃止した楽市・楽座です。',
      },
      {
        id: 'soq10',
        grade: '中2',
        prompt: '1853年に4隻の軍艦（黒船）を率いて浦賀に来航し、日本に開国を求めたアメリカの使節は誰か。',
        choices: ['ハリス', 'ペリー', 'プチャーチン', 'シーボルト'],
        answerIndex: 1,
        explanation: 'ペリーの来航により翌1854年に日米和親条約が結ばれ、江戸幕府の鎖国政策が終わりました。',
      },
      {
        id: 'soq11',
        grade: '中2',
        prompt: '1889年に大日本帝国憲法が発布されたことで日本がアジアで初めて確立した、憲法に基づき君主が統治する政治体制を何というか。',
        choices: ['議院内閣制', '直接民主制', '立憲君主制', '連邦制'],
        answerIndex: 2,
        explanation: '憲法に従って天皇が統治する立憲君主制の国家体制が整えられました。',
      },
      {
        id: 'soq12',
        grade: '中3',
        prompt: '1929年にニューヨークのウォール街での株価大暴落をきっかけに世界中に広がった不況を何というか。',
        choices: ['オイルショック', '世界恐慌', 'バブル景気', '冷戦'],
        answerIndex: 1,
        explanation: '世界恐慌に対し、アメリカではニューディール政策、英仏はブロック経済で対応しました。',
      },
      {
        id: 'soq13',
        grade: '中3',
        prompt: '日本国憲法第25条で保障されている「健康で文化的な最低限度の生活を営む権利」を何というか。',
        choices: ['幸福追求権', '生存権', '表現の自由', '請願権'],
        answerIndex: 1,
        explanation: '社会権の中心である生存権が憲法第25条に規定されています。',
      },
      {
        id: 'soq14',
        grade: '中3',
        prompt: '日本の衆議院議員の任期（解散がない場合）は何年か。',
        choices: ['2年', '3年', '4年', '6年'],
        answerIndex: 2,
        explanation: '衆議院議員の任期は4年（ただし解散あり）、参議院議員の任期は6年（解散なし・3年ごとに半数改選）です。',
      },
      {
        id: 'soq15',
        grade: '中3',
        prompt: '市場において、需要量と供給量がちょうど一致したときに決まる価格を何というか。',
        choices: ['独占価格', '公共料金', '均衡価格', '最低賃金'],
        answerIndex: 2,
        explanation: '需要曲線と供給曲線が交わる点で決まる価格を均衡価格といいます。',
      },
    ],
  },
];

const SUBJECT_ICONS: Record<SubjectId, typeof Calculator> = {
  math: Calculator,
  english: Languages,
  japanese: ScrollText,
  science: FlaskConical,
  social: Globe2,
};

interface StudyPortalProps {
  apiBaseUrl: string;
  onLoginSuccess: (token: string) => void;
}

export function StudyPortal({ apiBaseUrl, onLoginSuccess }: StudyPortalProps) {
  const [activeSubjectId, setActiveSubjectId] = useState<SubjectId>('math');
  const [gradeFilter, setGradeFilter] = useState<'all' | '中1' | '中2' | '中3'>('all');
  const [redSheetOn, setRedSheetOn] = useState(false);
  const [revealedTermIds, setRevealedTermIds] = useState<Record<string, boolean>>({});
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});

  // Study timer (25 min default)
  const [timerSeconds, setTimerSeconds] = useState(25 * 60);
  const [timerRunning, setTimerRunning] = useState(false);

  // Login modal state
  const [loginOpen, setLoginOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  useEffect(() => {
    document.title = '中学・学習サイト';
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerSeconds((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const activeSubject = useMemo(
    () => SUBJECTS.find((s) => s.id === activeSubjectId) ?? SUBJECTS[0],
    [activeSubjectId],
  );

  const visibleTerms = useMemo(
    () =>
      activeSubject.terms.filter(
        (t) => gradeFilter === 'all' || t.grade === gradeFilter,
      ),
    [activeSubject, gradeFilter],
  );

  const visibleQuestions = useMemo(
    () =>
      activeSubject.questions.filter(
        (q) => gradeFilter === 'all' || q.grade === gradeFilter,
      ),
    [activeSubject, gradeFilter],
  );

  const totalAnswered = Object.keys(selectedAnswers).length;
  const totalCorrect = SUBJECTS.flatMap((s) => s.questions).filter(
    (q) => selectedAnswers[q.id] === q.answerIndex,
  ).length;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const pw = passwordInput;
    if (!pw) {
      setLoginError('パスワードを入力してください。');
      return;
    }

    setLoggingIn(true);
    setLoginError('');
    try {
      let res = await apiFetch(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pw }),
        },
        apiBaseUrl,
      );
      if (res.status === 404 && apiBaseUrl.trim() && !isGasRuntime(apiBaseUrl)) {
        res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pw }),
        });
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.token) {
        setLoginError(data.error || '認証に失敗しました。');
        return;
      }
      setPasswordInput('');
      setLoginOpen(false);
      onLoginSuccess(data.token);
    } catch {
      setLoginError('サーバーとの通信に失敗しました。');
    } finally {
      setLoggingIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FB] text-slate-900 flex flex-col">
      {/* Study Portal Header matching clean Japanese junior-high learning portal */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
                中学・学習サイト
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                中学校5教科 要点整理＆確認ドリル（中1〜中3対応）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>{formatTimer(timerSeconds)}</span>
              <button
                type="button"
                onClick={() => setTimerRunning((v) => !v)}
                className="text-blue-700 hover:text-blue-900 font-sans font-medium"
              >
                {timerRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimerRunning(false);
                  setTimerSeconds(25 * 60);
                }}
                aria-label="タイマーリセット"
                className="text-slate-500 hover:text-slate-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setLoginError('');
                setPasswordInput('');
                setLoginOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-400 transition-colors whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-slate-600" />
              ログイン
            </button>
          </div>
        </div>

        {/* Subject Navigation Bar */}
        <div className="border-t border-slate-100 bg-slate-50/70">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {SUBJECTS.map((subj) => {
                const Icon = SUBJECT_ICONS[subj.id];
                const active = subj.id === activeSubjectId;
                return (
                  <button
                    key={subj.id}
                    type="button"
                    onClick={() => setActiveSubjectId(subj.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {subj.name}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              {(['all', '中1', '中2', '中3'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    gradeFilter === g
                      ? 'bg-slate-800 text-white'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {g === 'all' ? '全学年' : g}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        {/* Subject Overview + Score Summary */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex items-center justify-center w-8 h-8 rounded-lg font-bold text-sm border ${activeSubject.accentBg} ${activeSubject.accentText} ${activeSubject.accentBorder}`}
                >
                  {activeSubject.shortName}
                </span>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                  中学 {activeSubject.name}の重要単元・演習問題
                </h1>
              </div>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{activeSubject.summary}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">学習進捗（全教科合計）</span>
              <BookOpen className="w-4 h-4 text-blue-600" />
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {totalCorrect} <span className="text-sm font-normal text-slate-500">/ {totalAnswered} 問正解</span>
              </div>
              {totalAnswered > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedAnswers({})}
                  className="text-xs font-medium text-blue-600 hover:text-blue-800 whitespace-nowrap"
                >
                  やり直す
                </button>
              )}
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{
                  width: `${totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        </section>

        {/* Key Formulas & Terms with Red-Sheet Conceal Mode */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">
              {activeSubject.name}の重要ポイント・公式カード
            </h2>
            <button
              type="button"
              onClick={() => {
                setRedSheetOn((v) => !v);
                setRevealedTermIds({});
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                redSheetOn
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {redSheetOn ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {redSheetOn ? '赤シート ON（クリックで解答表示）' : '赤シートで暗記する'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleTerms.map((item) => {
              const hidden = redSheetOn && !revealedTermIds[item.id];
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!redSheetOn) return;
                    setRevealedTermIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                  }}
                  className={`rounded-xl border border-slate-200 bg-white p-4 space-y-2 shadow-sm ${
                    redSheetOn ? 'cursor-pointer hover:border-blue-300' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">{item.term}</span>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                      {item.grade}
                    </span>
                  </div>
                  <div
                    className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                      hidden
                        ? 'bg-rose-600 text-rose-600 select-none'
                        : 'bg-blue-50/80 text-blue-900'
                    }`}
                  >
                    {item.answer}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.note}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Interactive Practice Quiz */}
        <section className="space-y-4">
          <h2 className="text-lg font-bold text-slate-900">
            確認テスト（{visibleQuestions.length}問 · クリックですぐに採点）
          </h2>

          <div className="space-y-4">
            {visibleQuestions.map((q, idx) => {
              const chosen = selectedAnswers[q.id];
              const answered = chosen !== undefined;
              const isCorrect = answered && chosen === q.answerIndex;

              return (
                <div
                  key={q.id}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <span className="inline-block rounded bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                        問題 {idx + 1} · {q.grade}
                      </span>
                      <p className="text-sm sm:text-base font-semibold text-slate-900 whitespace-pre-line leading-relaxed pt-1">
                        {q.prompt}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {q.choices.map((choice, cIdx) => {
                      const isThisChosen = chosen === cIdx;
                      const isRightChoice = q.answerIndex === cIdx;
                      let btnStyle =
                        'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-blue-50 hover:border-blue-300';
                      if (answered) {
                        if (isRightChoice) {
                          btnStyle = 'border-emerald-400 bg-emerald-50 text-emerald-900 font-semibold';
                        } else if (isThisChosen) {
                          btnStyle = 'border-rose-400 bg-rose-50 text-rose-900';
                        } else {
                          btnStyle = 'border-slate-200 bg-white text-slate-400';
                        }
                      }

                      return (
                        <button
                          key={choice}
                          type="button"
                          onClick={() =>
                            setSelectedAnswers((prev) => ({ ...prev, [q.id]: cIdx }))
                          }
                          className={`rounded-lg border px-4 py-2.5 text-left text-sm transition-colors flex items-center justify-between gap-2 ${btnStyle}`}
                        >
                          <span>
                            {cIdx + 1}. {choice}
                          </span>
                          {answered && isRightChoice && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          )}
                          {answered && isThisChosen && !isRightChoice && (
                            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {answered && (
                    <div
                      className={`rounded-lg border px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                        isCorrect
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                          : 'border-amber-200 bg-amber-50/70 text-slate-800'
                      }`}
                    >
                      <span className="font-bold mr-2">
                        {isCorrect ? '正解！' : `不正解（正解: ${q.answerIndex + 1}）`}
                      </span>
                      {q.explanation}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        中学・学習サイト — 基礎定着・定期テスト対策ドリル
      </footer>

      {/* Hintless Login Modal */}
      {loginOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
          onClick={() => {
            if (!loggingIn) setLoginOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">ログイン</h2>
              <button
                type="button"
                onClick={() => setLoginOpen(false)}
                disabled={loggingIn}
                aria-label="閉じる"
                className="rounded-md p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="portal-login-pw" className="block text-xs font-medium text-slate-700">
                  パスワード
                </label>
                <input
                  id="portal-login-pw"
                  type="password"
                  autoFocus
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                />
              </div>

              {loginError && (
                <p className="text-xs text-rose-600 font-medium">{loginError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLoginOpen(false)}
                  disabled={loggingIn}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={loggingIn}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {loggingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  ログイン
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

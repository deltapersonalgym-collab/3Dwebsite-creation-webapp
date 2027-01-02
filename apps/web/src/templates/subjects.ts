/**
 * Things a site can be about, put together from the objects of the catalog. The AI names one of them for the
 * first view of a new site (server/ai/design); in the studio every part can be moved, colored or replaced.
 *
 * Units: a thing stands on y = 0 and is about 2 high. Angles are degrees.
 */
import {
  MOCKUP_KEYS,
  newId,
  type MockupKey,
  type ObjectKey,
  type SceneMaterial,
  type SceneObject,
} from '@mirai/site-schema';
import type { Say } from './scenes';

type Triple = [number, number, number];
type Words = [ja: string, en: string, ko: string];
type Finish = [kind: SceneMaterial['kind'], color?: string];

/** What a part is made of: what the site chose for the thing, what goes with it, or always the same. */
type Surface = 'main' | 'second' | Finish;
interface Part {
  key: ObjectKey;
  name: Words;
  at: Triple;
  scale: Triple;
  turn?: Triple;
  as: Surface;
}

/* ---- solids by their real measures. The catalog draws each around the origin (catalog.test.ts) ---- */

type Extra = { turn?: Triple };
const box = (
  name: Words,
  [w, h, d]: Triple,
  at: Triple,
  as: Surface,
  { turn }: Extra = {},
): Part => ({ key: 'box', name, at, scale: [w / 1.5, h / 1.5, d / 1.5], turn, as });
const tube = (
  name: Words,
  radius: number,
  height: number,
  at: Triple,
  as: Surface,
  { turn }: Extra = {},
): Part => ({
  key: 'cylinder',
  name,
  at,
  scale: [radius / 0.72, height / 1.6, radius / 0.72],
  turn,
  as,
});
const ball = (
  name: Words,
  size: number | Triple,
  at: Triple,
  as: Surface,
  { turn }: Extra = {},
): Part => ({
  key: 'sphere',
  name,
  at,
  scale: typeof size === 'number' ? [size, size, size] : size,
  turn,
  as,
});
/** A flat round plate that faces the front. */
const dial = (name: Words, radius: number, at: Triple, as: Surface, turn?: Triple): Part => ({
  key: 'disc',
  name,
  at,
  scale: [radius / 0.98, radius / 0.98, 0.3],
  turn,
  as,
});

const DARK: Finish = ['satin', '#1b1b1d'];
const STEEL: Finish = ['steel', '#cfd0d3'];
const LIGHT: Finish = ['glow', '#ffd9a0'];

/**
 * Each thing with the finish and the color it has unless the site says otherwise. The words in `of` tell the AI
 * what it stands for.
 */
interface Subject {
  of: string;
  finish: Finish;
  second: Finish;
  parts: Part[];
}

export const SUBJECTS = {
  cup: {
    of: 'カップ（カフェ、コーヒー、紅茶、喫茶）',
    finish: ['ceramic', '#f3f0ea'],
    second: ['ceramic', '#f3f0ea'],
    parts: [
      tube(['受け皿', 'Saucer', '받침 접시'], 1.05, 0.1, [0, 0.05, 0], 'second'),
      tube(['カップ', 'Cup', '컵'], 0.64, 1.1, [0, 0.66, 0], 'main'),
      {
        key: 'torus',
        name: ['持ち手', 'Handle', '손잡이'],
        at: [0.74, 0.7, 0],
        scale: [0.32, 0.36, 0.3],
        as: 'main',
      },
      dial(['飲み物', 'Drink', '음료'], 0.55, [0, 1.2, 0], ['gloss', '#3a2014'], [-90, 0, 0]),
    ],
  },
  dish: {
    of: '料理とふた（レストラン、食堂、ケータリング）',
    finish: ['chrome'],
    second: ['ceramic', '#f6f4ef'],
    parts: [
      tube(['台', 'Stand', '받침'], 0.95, 0.72, [0, 0.36, 0], 'second'),
      tube(['皿', 'Plate', '접시'], 1.2, 0.08, [0, 0.76, 0], 'second'),
      ball(['ふた', 'Cloche', '뚜껑'], 0.82, [0, 0.72, 0], 'main'),
      ball(['つまみ', 'Knob', '꼭지'], 0.1, [0, 1.6, 0], 'main'),
    ],
  },
  cake: {
    of: 'ケーキ（洋菓子店、パン、スイーツ）',
    finish: ['satin', '#f6e9dc'],
    second: ['gloss', '#d8382b'],
    parts: [
      tube(['脚', 'Foot', '다리'], 0.2, 0.5, [0, 0.25, 0], ['ceramic', '#f4f2ee']),
      tube(['台', 'Stand', '받침'], 1.08, 0.08, [0, 0.53, 0], ['ceramic', '#f4f2ee']),
      tube(['下の段', 'Lower tier', '아래 단'], 0.82, 0.58, [0, 0.86, 0], 'main'),
      tube(['上の段', 'Upper tier', '위 단'], 0.52, 0.48, [0, 1.39, 0], 'main'),
      ball(['果物', 'Fruit', '과일'], 0.17, [0, 1.77, 0], 'second'),
      ball(['果物', 'Fruit', '과일'], 0.11, [0.62, 1.24, 0.28], 'second'),
      ball(['果物', 'Fruit', '과일'], 0.11, [-0.3, 1.24, 0.61], 'second'),
    ],
  },
  plant: {
    of: '鉢植え（造園、農業、園芸、自然、環境、ウェルネス）',
    finish: ['satin', '#4d7a4a'],
    second: ['ceramic', '#efe9df'],
    parts: [
      tube(['鉢', 'Pot', '화분'], 0.48, 0.66, [0, 0.33, 0], 'second'),
      ball(['葉', 'Leaf', '잎'], [0.25, 0.72, 0.08], [0.02, 1.34, 0], 'main', {
        turn: [4, 20, -4],
      }),
      ball(['葉', 'Leaf', '잎'], [0.22, 0.62, 0.08], [0.42, 1.14, 0.1], 'main', {
        turn: [10, -20, -38],
      }),
      ball(['葉', 'Leaf', '잎'], [0.22, 0.62, 0.08], [-0.42, 1.12, 0.12], 'main', {
        turn: [12, 24, 40],
      }),
      ball(['葉', 'Leaf', '잎'], [0.2, 0.5, 0.08], [0.14, 1.0, 0.4], 'main', {
        turn: [46, 0, -14],
      }),
      ball(['葉', 'Leaf', '잎'], [0.2, 0.52, 0.08], [-0.1, 1.06, -0.4], 'main', {
        turn: [-44, 0, 12],
      }),
    ],
  },
  flower: {
    of: '花と花びん（花屋、ウェディング、贈り物）',
    finish: ['satin', '#e9879b'],
    second: ['ceramic', '#f3efe8'],
    parts: [
      ball(['花びん', 'Vase', '꽃병'], [0.5, 0.52, 0.5], [0, 0.5, 0], 'second'),
      tube(['花びんの口', 'Neck', '꽃병 입구'], 0.17, 0.34, [0, 1.06, 0], 'second'),
      tube(['茎', 'Stem', '줄기'], 0.025, 0.7, [0.02, 1.42, 0], ['satin', '#4d7a4a']),
      tube(['茎', 'Stem', '줄기'], 0.025, 0.62, [0.2, 1.33, 0], ['satin', '#4d7a4a'], {
        turn: [0, 0, -36],
      }),
      tube(['茎', 'Stem', '줄기'], 0.025, 0.62, [-0.19, 1.33, 0], ['satin', '#4d7a4a'], {
        turn: [0, 0, 36],
      }),
      ball(['花', 'Flower', '꽃'], 0.3, [0.02, 1.84, 0], 'main'),
      ball(['花', 'Flower', '꽃'], 0.23, [0.46, 1.6, 0.05], 'main'),
      ball(['花', 'Flower', '꽃'], 0.25, [-0.44, 1.62, 0.05], 'main'),
    ],
  },
  house: {
    of: '家（工務店、不動産、リフォーム、住宅）',
    finish: ['matte', '#f4f2ee'],
    second: ['satin', '#3a3f45'],
    parts: [
      box(['壁', 'Walls', '벽'], [1.5, 1.02, 1.2], [0, 0.51, 0], 'main'),
      box(['三角の壁', 'Gable', '박공벽'], [1.06, 1.06, 1.18], [0, 0.98, 0], 'main', {
        turn: [0, 0, 45],
      }),
      box(
        ['屋根（右）', 'Roof, right', '지붕(오른쪽)'],
        [1.34, 0.09, 1.42],
        [0.45, 1.34, 0],
        'second',
        {
          turn: [0, 0, -45],
        },
      ),
      box(
        ['屋根（左）', 'Roof, left', '지붕(왼쪽)'],
        [1.34, 0.09, 1.42],
        [-0.45, 1.34, 0],
        'second',
        {
          turn: [0, 0, 45],
        },
      ),
      box(['ドア', 'Door', '문'], [0.3, 0.6, 0.06], [-0.34, 0.3, 0.6], 'second'),
      box(['窓', 'Window', '창문'], [0.46, 0.36, 0.06], [0.28, 0.5, 0.6], LIGHT),
      box(['窓', 'Window', '창문'], [0.26, 0.26, 0.06], [0, 1.16, 0.59], LIGHT),
    ],
  },
  tower: {
    of: 'ビル（会社、士業、金融、建設、ホテル、都市）',
    finish: ['satin', '#e6eaec'],
    second: ['gloss', '#5d8798'],
    parts: [
      box(['敷地', 'Ground', '대지'], [2, 0.08, 1.5], [0, 0.04, 0], 'main'),
      box(['高い棟', 'Tall tower', '높은 동'], [0.62, 1.95, 0.62], [0.1, 1.05, -0.16], 'second'),
      box(
        ['中くらいの棟', 'Middle tower', '중간 동'],
        [0.5, 1.3, 0.5],
        [-0.56, 0.72, 0.12],
        'main',
      ),
      box(['低い棟', 'Low block', '낮은 동'], [0.56, 0.72, 0.56], [0.66, 0.44, 0.26], 'main'),
      tube(['木', 'Tree', '나무'], 0.03, 0.2, [-0.05, 0.17, 0.56], ['matte', '#7a5d44']),
      ball(['木', 'Tree', '나무'], 0.15, [-0.05, 0.38, 0.56], ['matte', '#5f8a5a']),
    ],
  },
  lamp: {
    of: '照明（インテリア、家具、雑貨、住まい）',
    finish: ['satin', '#e0553a'],
    second: ['steel', '#cfd0d3'],
    parts: [
      tube(['台', 'Base', '받침'], 0.5, 0.08, [0, 0.04, 0], 'main'),
      tube(['柱', 'Stem', '기둥'], 0.035, 1.25, [0, 0.68, 0], 'second'),
      ball(['電球', 'Bulb', '전구'], 0.2, [0, 1.24, 0], LIGHT),
      {
        key: 'cone',
        name: ['かさ', 'Shade', '갓'],
        at: [0, 1.62, 0],
        scale: [0.92, 0.44, 0.92],
        as: 'main',
      },
    ],
  },
  chair: {
    of: 'いす（家具、オフィス、木工、暮らし）',
    finish: ['satin', '#c98b55'],
    second: ['satin', '#c98b55'],
    parts: [
      box(['座面', 'Seat', '좌판'], [1.05, 0.12, 1], [0, 0.86, 0], 'main'),
      box(['背', 'Back', '등받이'], [1.05, 0.62, 0.1], [0, 1.66, -0.5], 'main', {
        turn: [-7, 0, 0],
      }),
      tube(['脚', 'Leg', '다리'], 0.05, 0.84, [-0.45, 0.42, 0.42], 'second'),
      tube(['脚', 'Leg', '다리'], 0.05, 0.84, [0.45, 0.42, 0.42], 'second'),
      tube(['脚', 'Leg', '다리'], 0.05, 1.66, [-0.45, 0.83, -0.44], 'second', { turn: [-3, 0, 0] }),
      tube(['脚', 'Leg', '다리'], 0.05, 1.66, [0.45, 0.83, -0.44], 'second', { turn: [-3, 0, 0] }),
    ],
  },
  watch: {
    of: '腕時計（時計店、精密機器）',
    finish: ['steel', '#cfd0d3'],
    second: ['rubber', '#1d1d1f'],
    parts: [
      box(['ベルト', 'Strap', '시곗줄'], [0.66, 2, 0.12], [0, 1, -0.06], 'second'),
      tube(['ケース', 'Case', '케이스'], 0.66, 0.24, [0, 1, 0.06], 'main', { turn: [90, 0, 0] }),
      dial(['文字盤', 'Dial', '다이얼'], 0.57, [0, 1, 0.19], ['satin', '#f6f6f4']),
      box(['短い針', 'Hour hand', '시침'], [0.05, 0.3, 0.02], [-0.11, 1.08, 0.225], DARK, {
        turn: [0, 0, 54],
      }),
      box(['長い針', 'Minute hand', '분침'], [0.035, 0.44, 0.02], [0.17, 1.11, 0.235], DARK, {
        turn: [0, 0, -57],
      }),
      tube(['りゅうず', 'Crown', '용두'], 0.07, 0.1, [0.71, 1, 0.06], 'main', { turn: [0, 0, 90] }),
    ],
  },
  jewel: {
    of: '指輪（宝飾、ブライダル、アクセサリー）',
    finish: ['gold'],
    second: ['glass', '#dff0f5'],
    parts: [
      {
        key: 'torus',
        name: ['指輪', 'Ring', '반지'],
        at: [0, 0.72, 0],
        scale: [0.74, 0.74, 0.46],
        as: 'main',
      },
      tube(['石座', 'Setting', '난집'], 0.17, 0.14, [0, 1.46, 0], 'main'),
      {
        key: 'gem',
        name: ['石', 'Stone', '보석'],
        at: [0, 1.74, 0],
        scale: [0.36, 0.36, 0.36],
        as: 'second',
      },
    ],
  },
  camera: {
    of: 'カメラ（写真館、映像制作、メディア）',
    finish: ['satin', '#1f1f21'],
    second: ['steel', '#cfd0d3'],
    parts: [
      box(['本体', 'Body', '본체'], [1.9, 1.12, 0.56], [0, 0.62, 0], 'main'),
      box(['上の部分', 'Top', '윗부분'], [0.72, 0.26, 0.44], [0, 1.27, 0], 'second'),
      tube(['レンズの筒', 'Lens barrel', '렌즈 통'], 0.46, 0.5, [0, 0.62, 0.48], 'second', {
        turn: [90, 0, 0],
      }),
      dial(['レンズ', 'Lens', '렌즈'], 0.36, [0, 0.62, 0.74], ['obsidian']),
      tube(['シャッター', 'Shutter', '셔터'], 0.11, 0.1, [0.66, 1.22, 0], ['gloss', '#d8382b']),
    ],
  },
  speaker: {
    of: 'スピーカー（音響、家電、音楽）',
    finish: ['fabric', '#5d5d64'],
    second: ['glow', '#ff8a4a'],
    parts: [
      tube(['台座', 'Foot', '받침'], 0.66, 0.08, [0, 0.04, 0], ['rubber', '#0c0c0d']),
      tube(['本体', 'Body', '본체'], 0.69, 1.74, [0, 0.94, 0], 'main'),
      {
        key: 'ring',
        name: ['光の輪', 'Light ring', '빛의 고리'],
        at: [0, 1.82, 0],
        scale: [0.7, 0.7, 0.5],
        turn: [90, 0, 0],
        as: 'second',
      },
      {
        key: 'disc',
        name: ['天板', 'Top plate', '윗판'],
        at: [0, 1.87, 0],
        scale: [0.7, 0.7, 0.5],
        turn: [-90, 0, 0],
        as: STEEL,
      },
    ],
  },
  jar: {
    of: '化粧品の容器（コスメ、美容室、エステ、香り）',
    finish: ['frosted', '#e9e2da'],
    second: ['gold'],
    parts: [
      tube(['容器', 'Jar', '용기'], 0.72, 0.86, [-0.42, 0.43, 0.1], 'main'),
      tube(['ふた', 'Lid', '뚜껑'], 0.74, 0.32, [-0.42, 1.02, 0.1], 'second'),
      tube(['びん', 'Bottle', '병'], 0.34, 1.3, [0.62, 0.65, -0.16], 'main'),
      tube(['びんのふた', 'Cap', '병뚜껑'], 0.2, 0.52, [0.62, 1.56, -0.16], 'second'),
    ],
  },
  dumbbell: {
    of: 'ダンベル（ジム、フィットネス、整体、スポーツ）',
    finish: ['rubber', '#1d1d1f'],
    second: ['chrome'],
    parts: [
      tube(['握る部分', 'Handle', '손잡이'], 0.11, 1.5, [0, 0.74, 0], 'second', {
        turn: [0, 0, 90],
      }),
      tube(['重り（右）', 'Weight, right', '원판(오른쪽)'], 0.74, 0.3, [0.66, 0.74, 0], 'main', {
        turn: [0, 0, 90],
      }),
      tube(['重り（左）', 'Weight, left', '원판(왼쪽)'], 0.74, 0.3, [-0.66, 0.74, 0], 'main', {
        turn: [0, 0, 90],
      }),
      tube(
        ['外の重り（右）', 'Outer weight, right', '바깥 원판(오른쪽)'],
        0.54,
        0.26,
        [0.95, 0.74, 0],
        'main',
        {
          turn: [0, 0, 90],
        },
      ),
      tube(
        ['外の重り（左）', 'Outer weight, left', '바깥 원판(왼쪽)'],
        0.54,
        0.26,
        [-0.95, 0.74, 0],
        'main',
        {
          turn: [0, 0, 90],
        },
      ),
    ],
  },
  gear: {
    of: '歯車（製造業、機械、工場、整備）',
    finish: ['steel', '#cfd0d3'],
    second: ['satin', '#26282b'],
    parts: [
      ...[0, 45, 90, 135].map((z) =>
        box(['歯', 'Teeth', '톱니'], [2, 0.34, 0.4], [0, 1, 0], 'main', { turn: [0, 0, z] }),
      ),
      tube(['歯車', 'Gear', '톱니바퀴'], 0.8, 0.44, [0, 1, 0], 'main', { turn: [90, 0, 0] }),
      tube(['軸', 'Axle', '축'], 0.27, 0.66, [0, 1, 0], 'second', { turn: [90, 0, 0] }),
    ],
  },
  orbit: {
    of: '球と軌道（IT、コンサルティング、通信、研究、国際）',
    finish: ['gloss', '#2f5dd0'],
    second: ['chrome'],
    parts: [
      ball(['中心の球', 'Core', '중심 구'], 0.58, [0, 1, 0], 'main'),
      {
        key: 'ring',
        name: ['軌道', 'Orbit', '궤도'],
        at: [0, 1, 0],
        scale: [0.98, 0.98, 0.9],
        turn: [72, 14, 0],
        as: 'second',
      },
      {
        key: 'ring',
        name: ['外の軌道', 'Outer orbit', '바깥 궤도'],
        at: [0, 1, 0],
        scale: [1.25, 1.25, 0.9],
        turn: [58, -32, 0],
        as: 'second',
      },
      ball(['回る球', 'Satellite', '위성'], 0.13, [0.92, 1.32, 0.1], 'second'),
      ball(['回る球', 'Satellite', '위성'], 0.1, [-1.02, 0.5, 0.42], 'main'),
    ],
  },
  chip: {
    of: '半導体（電子部品、AI、データ、セキュリティ）',
    finish: ['satin', '#1b1c20'],
    second: ['gold'],
    parts: [
      box(['基板', 'Board', '기판'], [1.9, 0.1, 1.9], [0, 0.1, 0], ['satin', '#20463c']),
      box(['端子', 'Contacts', '단자'], [1.5, 0.08, 1.12], [0, 0.19, 0], 'second'),
      box(['端子', 'Contacts', '단자'], [1.12, 0.08, 1.5], [0, 0.19, 0], 'second'),
      box(['本体', 'Chip', '칩'], [1.16, 0.24, 1.16], [0, 0.32, 0], 'main'),
      box(['光る部分', 'Light', '빛나는 부분'], [0.5, 0.06, 0.5], [0, 0.45, 0], LIGHT),
    ],
  },
  paw: {
    of: '肉球（ペット、動物病院、トリミング）',
    finish: ['gloss', '#e89aa6'],
    second: ['gloss', '#e89aa6'],
    parts: [
      ball(['手のひら', 'Pad', '발바닥'], [0.62, 0.52, 0.26], [0, 0.56, 0], 'main'),
      ball(['指', 'Toe', '발가락'], [0.22, 0.29, 0.18], [-0.72, 1.08, 0], 'second', {
        turn: [0, 0, 26],
      }),
      ball(['指', 'Toe', '발가락'], [0.24, 0.32, 0.18], [-0.27, 1.46, 0], 'second', {
        turn: [0, 0, 8],
      }),
      ball(['指', 'Toe', '발가락'], [0.24, 0.32, 0.18], [0.27, 1.46, 0], 'second', {
        turn: [0, 0, -8],
      }),
      ball(['指', 'Toe', '발가락'], [0.22, 0.29, 0.18], [0.72, 1.08, 0], 'second', {
        turn: [0, 0, -26],
      }),
    ],
  },
  mountain: {
    of: '山（旅行、宿、温泉、アウトドア、地域）',
    finish: ['matte', '#6f8f88'],
    second: ['gloss', '#f2b04a'],
    parts: [
      {
        key: 'cone',
        name: ['高い山', 'High peak', '높은 산'],
        at: [0.1, 0.84, -0.3],
        scale: [1.15, 1.05, 0.9],
        as: 'main',
      },
      {
        key: 'cone',
        name: ['左の山', 'Left peak', '왼쪽 산'],
        at: [-0.8, 0.5, 0.1],
        scale: [0.85, 0.62, 0.75],
        as: 'main',
      },
      {
        key: 'cone',
        name: ['右の山', 'Right peak', '오른쪽 산'],
        at: [0.92, 0.4, 0.2],
        scale: [0.72, 0.5, 0.65],
        as: 'main',
      },
      ball(['太陽', 'Sun', '해'], 0.28, [-0.72, 1.62, -0.5], 'second'),
    ],
  },
  parcels: {
    of: '荷物（物流、配送、通販、引っ越し）',
    finish: ['matte', '#c9a27a'],
    second: ['satin', '#f4f1ea'],
    parts: [
      box(['下の箱', 'Lower box', '아래 상자'], [1.5, 0.92, 1.2], [0, 0.46, 0], 'main'),
      box(['下の箱のテープ', 'Tape', '테이프'], [0.2, 0.94, 1.22], [0, 0.46, 0], 'second'),
      box(['上の箱', 'Upper box', '위 상자'], [0.96, 0.7, 0.86], [-0.14, 1.28, 0.02], 'main', {
        turn: [0, 18, 0],
      }),
      box(['上の箱のテープ', 'Tape', '테이프'], [0.15, 0.72, 0.88], [-0.14, 1.28, 0.02], 'second', {
        turn: [0, 18, 0],
      }),
    ],
  },
  books: {
    of: '本（学校、塾、出版、図書、法律）',
    finish: ['matte', '#2b4a6f'],
    second: ['matte', '#d9a441'],
    parts: [
      box(['下の本', 'Lower book', '아래 책'], [1.7, 0.3, 1.24], [0, 0.15, 0], 'main'),
      box(
        ['まん中の本', 'Middle book', '가운데 책'],
        [1.52, 0.24, 1.12],
        [0.06, 0.42, 0],
        'second',
        {
          turn: [0, 11, 0],
        },
      ),
      box(
        ['上の本', 'Upper book', '위 책'],
        [1.36, 0.28, 1.02],
        [-0.04, 0.68, 0],
        ['matte', '#efe9dd'],
        {
          turn: [0, -9, 0],
        },
      ),
      ball(['りんご', 'Apple', '사과'], [0.32, 0.3, 0.32], [0.05, 1.12, 0], ['gloss', '#d8382b']),
    ],
  },
  cross: {
    of: '十字と錠剤（病院、歯科、薬局、介護）',
    finish: ['gloss', '#2aa58a'],
    second: ['ceramic', '#f6f6f4'],
    parts: [
      box(['横の棒', 'Bar', '가로 막대'], [1.5, 0.52, 0.46], [0, 1, 0], 'main'),
      box(['縦の棒', 'Post', '세로 막대'], [0.52, 1.5, 0.46], [0, 1, 0], 'main'),
      {
        key: 'capsule',
        name: ['錠剤', 'Pill', '알약'],
        at: [0.86, 0.26, 0.5],
        scale: [0.42, 0.42, 0.42],
        turn: [0, 20, 72],
        as: 'second',
      },
    ],
  },
  gift: {
    of: '贈り物（ギフト、雑貨、イベント、子ども）',
    finish: ['satin', '#d8382b'],
    second: ['satin', '#f4ead8'],
    parts: [
      box(['箱', 'Box', '상자'], [1.4, 1.1, 1.4], [0, 0.55, 0], 'main'),
      box(['ふた', 'Lid', '뚜껑'], [1.54, 0.26, 1.54], [0, 1.18, 0], 'main'),
      box(['リボン', 'Ribbon', '리본'], [0.24, 1.33, 1.56], [0, 0.67, 0], 'second'),
      box(['リボン', 'Ribbon', '리본'], [1.56, 1.33, 0.24], [0, 0.67, 0], 'second'),
      {
        key: 'torus',
        name: ['結び目（右）', 'Bow, right', '매듭(오른쪽)'],
        at: [0.27, 1.5, 0],
        scale: [0.27, 0.2, 0.4],
        turn: [0, 0, 24],
        as: 'second',
      },
      {
        key: 'torus',
        name: ['結び目（左）', 'Bow, left', '매듭(왼쪽)'],
        at: [-0.27, 1.5, 0],
        scale: [0.27, 0.2, 0.4],
        turn: [0, 0, -24],
        as: 'second',
      },
    ],
  },
} satisfies Record<string, Subject>;

type BuiltKey = keyof typeof SUBJECTS;
/** Solids without a meaning of their own, for sites about something that has no shape. */
const PLAIN = {
  knot: '結び目（デザイン、アート、抽象的な題材）',
  gem: '宝石の形（高級感、上質さ）',
  torus: '輪（循環、つながり）',
  sphere: '球（シンプル、ミニマル）',
  heart: 'ハート（医療、福祉、結婚、応援）',
  star: '星（イベント、キャンペーン、エンターテインメント）',
  arch: 'アーチ（建築、空間、式場）',
} as const satisfies Partial<Record<ObjectKey, string>>;
type PlainKey = keyof typeof PLAIN;
const MOCKUPS: Record<MockupKey, string> = {
  phone: 'スマートフォン（アプリ、予約、SNS）',
  tablet: 'タブレット（業務アプリ、注文）',
  laptop: 'ノートパソコン（Webサービス、SaaS、スクール）',
  browser: 'ブラウザーの画面（Webサービス）',
  card: 'カード（会員、決済、名刺）',
  frame: '額（写真、絵、ギャラリー）',
  poster: 'ポスター（印刷、展示、映画）',
  package: '箱の商品（食品、お茶、日用品）',
  bottle: 'ガラスびん（飲料、酒、香水）',
  can: '缶（飲料、ビール、食品）',
  book: '1冊の本（著者、出版）',
};

export type SubjectKey = BuiltKey | PlainKey | MockupKey;
export const SUBJECT_KEYS = [
  ...(Object.keys(SUBJECTS) as BuiltKey[]),
  ...(Object.keys(PLAIN) as PlainKey[]),
  ...MOCKUP_KEYS,
] as const;
/** What each stands for, in the words the AI is given. */
export const SUBJECT_MEANING = Object.fromEntries(
  SUBJECT_KEYS.map((k) => [
    k,
    k in SUBJECTS
      ? SUBJECTS[k as BuiltKey].of
      : k in PLAIN
        ? PLAIN[k as PlainKey]
        : MOCKUPS[k as MockupKey],
  ]),
) as Record<SubjectKey, string>;

/**
 * Measures of a single object of the catalog: its height, how far its middle is above its lowest point, and how far it
 * reaches to the side.
 */
const SIZE: Record<PlainKey | MockupKey, [height: number, middle: number, reach: number]> = {
  knot: [2.16, 1.08, 1.13],
  gem: [1.34, 0.92, 1],
  torus: [1.98, 0.99, 0.99],
  sphere: [2, 1, 1],
  heart: [1.92, 0.86, 0.98],
  star: [1.76, 0.79, 0.92],
  arch: [1.84, 0.92, 0.78],
  phone: [1.98, 0.99, 0.49],
  tablet: [2, 1, 0.76],
  laptop: [1.44, 0.65, 1.3],
  browser: [1.54, 0.77, 1.15],
  card: [1.18, 0.59, 0.93],
  frame: [2, 1, 0.8],
  poster: [1.84, 0.92, 0.65],
  package: [1.6, 0.8, 0.66],
  bottle: [1.88, 0.94, 0.37],
  can: [1.84, 0.91, 0.43],
  book: [1.68, 0.84, 0.56],
};
/** The same for the things that are put together, which stand on y = 0. */
const BUILT_SIZE: Record<BuiltKey, [height: number, reach: number]> = {
  cup: [1.24, 1.06],
  dish: [1.7, 1.2],
  cake: [1.94, 1.08],
  plant: [2.06, 0.9],
  flower: [2.14, 0.7],
  house: [1.85, 1.05],
  tower: [2.03, 1.25],
  lamp: [2.02, 0.77],
  chair: [1.98, 0.76],
  watch: [2, 0.76],
  jewel: [1.9, 0.74],
  camera: [1.42, 1.1],
  speaker: [1.9, 0.7],
  jar: [1.82, 1.16],
  dumbbell: [1.48, 1.2],
  gear: [2, 1],
  orbit: [2.1, 1.24],
  chip: [0.48, 1.34],
  paw: [1.78, 0.95],
  mountain: [1.9, 1.52],
  parcels: [1.64, 0.96],
  books: [1.42, 1.05],
  cross: [1.75, 1.2],
  gift: [1.7, 1.1],
};
const sizeOf = (key: SubjectKey): [height: number, reach: number] => {
  if (key in SUBJECTS) return BUILT_SIZE[key as BuiltKey];
  const [height, , reach] = SIZE[key as PlainKey | MockupKey];
  return [height, reach];
};
/** The scale at which a thing fills a place of this height and this width from its middle. */
/** A thousandth is finer than anybody sees. */
export const round = (n: number) => Math.round(n * 1000) / 1000;
export function scaleFor(key: SubjectKey, height: number, reach: number): number {
  const [h, r] = sizeOf(key);
  return round(Math.min(height / h, reach / r));
}
export const partsOf = (key: SubjectKey): number =>
  key in SUBJECTS ? SUBJECTS[key as BuiltKey].parts.length : 1;

/** The color a thing has by itself. */
export const colorOf = (key: SubjectKey): string | undefined =>
  key in SUBJECTS ? (SUBJECTS[key as BuiltKey] as Subject).finish[1] : undefined;

export interface Chosen {
  key: SubjectKey;
  color?: string;
  finish?: SceneMaterial['kind'];
}

/** The least a document allows an object to be scaled to. Only hands of clocks and the like come near it. */
const THINNEST = 0.01;
/** Finishes that bring a color of their own, which a chosen color would spoil. */
const OWN_COLOR = new Set<SceneMaterial['kind']>(['gold', 'copper', 'chrome', 'obsidian']);

/**
 * The things among the objects of a scene, in their order, recognized by the names and the kinds of their parts. What
 * somebody has renamed or taken apart is no thing of ours any more.
 */
export function thingsAmong(
  objects: SceneObject[],
  say: Say,
): { thing: Chosen; ids: string[]; names: string[] }[] {
  const taken = new Set<string>();
  const out: { at: number; thing: Chosen; ids: string[]; names: string[] }[] = [];
  for (const key of SUBJECT_KEYS) {
    const subject: Subject | undefined = key in SUBJECTS ? SUBJECTS[key as BuiltKey] : undefined;
    const parts = subject
      ? subject.parts.map((p) => ({ key: p.key as string, name: say(p.name), as: p.as }))
      : [{ key: key as string, name: undefined, as: 'main' as const }];
    const own: SceneObject[] = [];
    for (const p of parts) {
      const o = objects.find(
        (o) =>
          !taken.has(o.id) &&
          !own.includes(o) &&
          o.source.kind === 'catalog' &&
          o.source.key === p.key &&
          o.name === p.name,
      );
      if (o) own.push(o);
    }
    if (own.length < parts.length) continue;
    for (const o of own) taken.add(o.id);
    const made = own[parts.findIndex((p) => p.as === 'main')]?.material;
    const [kind, color] = subject?.finish ?? [];
    out.push({
      at: objects.indexOf(own[0]!),
      thing: {
        key,
        ...(made && made.kind !== kind ? { finish: made.kind } : {}),
        ...(made?.color && made.color !== color ? { color: made.color } : {}),
      },
      ids: own.map((o) => o.id),
      names: own.flatMap((o) => (o.name ? [o.name] : [])),
    });
  }
  return out.sort((a, b) => a.at - b.at).map(({ at: _at, ...found }) => found);
}

/** The objects of a thing that stands at a place of a set. */
export function standing(
  { key, color, finish }: Chosen,
  /** Where the middle of its foot is. */
  [x, y, z]: Triple,
  scale: number,
  say: Say,
): SceneObject[] {
  const object = (o: Omit<SceneObject, 'id'>): SceneObject => ({ id: newId('object'), ...o });
  if (!(key in SUBJECTS)) {
    const kind = finish ?? (key === 'knot' && !color ? 'obsidian' : undefined);
    const plain = !(MOCKUP_KEYS as readonly string[]).includes(key);
    return [
      object({
        source: { kind: 'catalog', key: key as PlainKey | MockupKey },
        position: [x, y + SIZE[key as PlainKey | MockupKey][1] * scale, z].map(round) as Triple,
        rotation: [0, 0, 0],
        scale: [scale, scale, scale],
        ...(kind || color
          ? {
              material: {
                kind: kind ?? (plain ? 'gloss' : 'satin'),
                ...(color && !(kind && OWN_COLOR.has(kind)) ? { color } : {}),
              },
            }
          : {}),
      }),
    ];
  }
  const subject: Subject = SUBJECTS[key as BuiltKey];
  const own = subject.finish;
  const kind = finish ?? (color && OWN_COLOR.has(own[0]) ? 'satin' : own[0]);
  const main: Finish = [kind, OWN_COLOR.has(kind) ? undefined : (color ?? own[1])];
  // Where both are alike by nature, they stay alike
  const second =
    subject.second[0] === own[0] && subject.second[1] === own[1] ? main : subject.second;
  return subject.parts.map((p) => {
    const [surface, tone] = p.as === 'main' ? main : p.as === 'second' ? second : p.as;
    return object({
      source: { kind: 'catalog', key: p.key },
      name: say(p.name),
      position: [x + p.at[0] * scale, y + p.at[1] * scale, z + p.at[2] * scale].map(
        round,
      ) as Triple,
      rotation: p.turn ?? [0, 0, 0],
      scale: p.scale.map((n) => round(Math.max(THINNEST, n * scale))) as Triple,
      material: { kind: surface, ...(tone ? { color: tone } : {}) },
    });
  });
}

import {
  idbDeleteValue,
  idbGetValue,
  idbSetValue,
  PERSIST_KEYS,
} from '../utils/studioPersistenceIdb';

/**
 * 한국어 Danbooru 태그 CSV 사전 엔진
 * - 기본 내장 한국어 Danbooru 태그 350+개 자동 탑재
 * - 사용자 커스텀 CSV 가져오기 (UTF-8 / BOM / Windows 한국어 CP949·EUC-KR 자동 디코딩)
 * - 컬럼 순서 자동 판별: (영문태그,한국어설명) 또는 (한국어설명,영문태그) 모두 지원
 * - 띄어쓰기 무시 한국어 검색 ("긴머리" -> "긴 머리" -> "long hair") + 영문 태그 검색
 */

export interface KoreanTagEntry {
  tag: string; // e.g. "long hair"
  rawTag: string; // e.g. "long_hair"
  ko: string; // e.g. "긴 머리"
  searchKo: string; // lowercased, space-stripped Korean for instant matching
  searchEn: string; // lowercased English with spaces/underscores normalized
}

export interface KoreanTagDictionaryMeta {
  count: number;
  isCustom: boolean;
  fileName: string;
}

const STORAGE_KEY_CUSTOM_CSV = 'kora_korean_tag_csv_v1';
const STORAGE_KEY_CUSTOM_META = 'kora_korean_tag_csv_meta_v1';

export const BUILTIN_KOREAN_DANBOORU_CSV = `masterpiece,걸작 / 마스터피스
best_quality,최고 화질 / 고품질
highres,고해상도
absurdres,초고해상도
ultra_detailed,초정밀 디테일
intricate_details,섬세한 디테일
cinematic_lighting,영화 같은 조명 / 시네마틱 조명
volumetric_lighting,볼류메트릭 조명 / 빛줄기
soft_lighting,부드러운 조명
dramatic_lighting,극적인 조명
rim_lighting,역광 테두리 빛 / 림 라이트
backlighting,역광
natural_lighting,자연광
studio_lighting,스튜디오 조명
ray_tracing,레이 트레이싱
photorealistic,실사 / 포토리얼리스틱
realistic,사실적인 / 리얼리스틱
anime_style,애니메이션 화풍 / 애니풍
cel_shading,셀 채색
watercolor_(medium),수채화
oil_painting_(medium),유화
sketch,스케치 / 드로잉
lineart,선화 / 라인아트
flat_color,단색 채색 / 플랫 컬러
pastel_colors,파스텔 톤
vibrant_colors,선명한 색감
monochrome,흑백 / 단색
greyscale,그레이스케일
retro_artstyle,레트로 화풍
cyberpunk,사이버펑크
steampunk,스팀펑크
fantasy,판타지
sci-fi,SF / 공상과학
1girl,소녀 1명 / 여자 1명
2girls,소녀 2명 / 여자 2명
multiple_girls,여러 명의 소녀
1boy,소년 1명 / 남자 1명
2boys,소년 2명 / 남자 2명
1girl_1boy,남녀 1쌍 / 커플
solo,단독 / 솔로
solo_focus,단독 포커스
couple,커플 / 연인
chibi,치비 / SD 캐릭터
portrait,초상화 / 인물화
upper_body,상반신
cowboy_shot,무릎 위 구도 / 카우보이 샷
full_body,전신
close-up,클로즈업 / 확대
face_focus,얼굴 클로즈업
from_above,위에서 내려다본 구도 / 부감
from_below,아래에서 올려다본 구도 / 앙각
from_behind,뒷모습
from_side,옆모습 / 측면
dutch_angle,기울어진 구도 / 더치 앵글
fisheye,어안 렌즈
wide_shot,광각 샷 / 원경
depth_of_field,피사계 심도 / 배경 흐림
bokeh,보케 / 빛망울
looking_at_viewer,정면 응시 / 카메라를 바라봄
looking_away,시선 회피 / 딴 곳을 봄
looking_back,뒤돌아봄
looking_up,위를 올려다봄
looking_down,아래를 내려다봄
long_hair,긴 머리
very_long_hair,매우 긴 머리
medium_hair,중간 길이 머리 / 중단발
short_hair,짧은 머리 / 숏컷
bob_cut,단발머리 / 보브컷
hime_cut,히메컷
ponytail,포니테일
high_ponytail,하이 포니테일
side_ponytail,사이드 포니테일
twintails,트윈테일 / 양갈래
low_twintails,낮은 양갈래
braid,땋은 머리
single_braid,한 갈래 땋은 머리
twin_braids,양갈래 땋은 머리
hair_bun,똥머리 / 번 헤어
double_bun,양쪽 만두머리
wavy_hair,웨이브 머리
curly_hair,곱슬머리
straight_hair,생머리
messy_hair,헝클어진 머리
floating_hair,바람에 날리는 머리
bangs,앞머리
blunt_bangs,일자 앞머리
parted_bangs,갈라진 앞머리
sidelocks,옆머리
ahoge,바보털 / 아호게
black_hair,검은 머리 / 흑발
blonde_hair,금발 / 노란 머리
brown_hair,갈색 머리 / 갈발
silver_hair,은발 / 백발
white_hair,흰 머리 / 백발
grey_hair,회색 머리
red_hair,빨간 머리 / 적발
pink_hair,분홍 머리 / 핑발
blue_hair,파란 머리 / 청발
light_blue_hair,하늘색 머리
purple_hair,보라색 머리 / 자발
green_hair,초록색 머리 / 녹발
orange_hair,주황색 머리
multicolored_hair,투톤 머리 / 다색 머리
gradient_hair,그라데이션 머리
blue_eyes,파란 눈 / 벽안
red_eyes,빨간 눈 / 적안
green_eyes,초록 눈 / 녹안
brown_eyes,갈색 눈 / 갈안
amber_eyes,호박색 눈 / 금안
yellow_eyes,노란 눈 / 금안
purple_eyes,보라색 눈 / 자안
pink_eyes,분홍색 눈
grey_eyes,회색 눈
black_eyes,검은 눈 / 흑안
heterochromia,오드아이 / 홍채이색증
glowing_eyes,빛나는 눈
closed_eyes,감은 눈
half-closed_eyes,반쯤 감은 눈 / 나른한 눈
one_eye_closed,윙크 / 한쪽 눈 감음
tareme,처진 눈매 / 순한 눈
tsurime,올라간 눈매 / 날카로운 눈
detailed_eyes,섬세한 눈동자
sparkling_eyes,반짝이는 눈
smile,미소
light_smile,살짝 미소
grin,활짝 웃음 / 히죽
open_mouth,입 벌림
closed_mouth,다문 입
laughing,웃고 있음
blush,홍조 / 얼굴 붉힘
embarrassed,부끄러워함 / 당황
shy,수줍어함
serious,진지한 표정
expressionless,무표정
sad,슬픈 표정
crying,울고 있음
tears,눈물
angry,화난 표정
surprised,놀란 표정
smug,의기양양한 표정 / 능글맞음
pout,삐짐 / 볼 부풀림
wink,윙크
sleepy,졸린 표정
cat_ears,고양이 귀 / 네코미미
fox_ears,여우 귀
wolf_ears,늑대 귀
rabbit_ears,토끼 귀
elf_ears,엘프 귀 / 뾰족한 귀
horns,뿔
demon_horns,악마 뿔
angel_wings,천사 날개
demon_wings,악마 날개
halo,천사 고리 / 헤일로
tail,꼬리
cat_tail,고양이 꼬리
glasses,안경
round_eyewear,동그란 안경
sunglasses,선글라스
hair_ribbon,머리 리본
hair_ornament,머리 장식
hairpin,머리핀
hairband,머리띠
beret,베레모
hat,모자
witch_hat,마녀 모자
hood,후드
hood_up,후드 씀
headphones,헤드폰
earrings,귀걸이
necklace,목걸이
choker,초커
scarf,목도리 / 스카프
gloves,장갑
fingerless_gloves,반장갑
school_uniform,교복
serafuku,세일러복
blazer,블레이저 / 자켓 교복
white_shirt,흰 셔츠
collared_shirt,카라 셔츠
sweater,스웨터 / 니트
cardigan,가디건
hoodie,후드티
jacket,재킷
coat,코트
trench_coat,트렌치 코트
dress,원피스 / 드레스
sundress,여름 원피스
wedding_dress,웨딩드레스
evening_gown,이브닝 드레스
gothic_lolita,고딕 로리타
maid,메이드복
maid_headdress,메이드 머리띠
kimono,기모노
yukata,유카타
hanbok,한복
china_dress,치파오 / 차이나 드레스
armor,갑옷 / 아머
knight,기사
cloak,망토
cape,케이프
t-shirt,티셔츠
tank_top,민소매 / 탱크톱
crop_top,크롭톱
skirt,치마 / 스커트
pleated_skirt,주름치마
miniskirt,미니스커트
long_skirt,롱스커트
jeans,청바지
shorts,반바지
pants,바지
thighhighs,니삭스 / 사이하이 삭스
pantyhose,팬티스타킹 / 스타킹
black_pantyhose,검은 스타킹
socks,양말
boots,부츠
high_heels,하이힐
sneakers,운동화
loafers,로퍼
swimsuit,수영복
bikini,비키니
one-piece_swimsuit,원피스 수영복
sportswear,운동복
track_suit,트레이닝복
pajamas,잠옷 / 파자마
suit,정장 / 수트
necktie,넥타이
ribbon,리본
bow,나비 리본
standing,서 있음
sitting,앉아 있음
lying,누워 있음
kneeling,무릎 꿇음
walking,걷고 있음
running,달리고 있음
jumping,점프 / 뛰어오름
leaning_forward,몸을 앞으로 숙임
arms_crossed,팔짱 낌
hands_on_hips,허리에 손
hand_on_chin,턱에 손
peace_sign,브이 포즈 / 피스 사인
waving,손 흔듦
holding_sword,검을 들고 있음
holding_book,책을 들고 있음
holding_cup,컵을 들고 있음
holding_umbrella,우산을 쓰고 있음
holding_flower,꽃을 들고 있음
drinking_coffee,커피 마시는 중
reading,독서 중
sleeping,자고 있음
outdoors,야외 / 실외
indoors,실내
city,도시 / 시내
cityscape,도시 풍경
night_city,도시 야경
street,거리 / 길거리
alley,골목길
cafe,카페
coffee_shop,커피숍
classroom,교실
school,학교
library,도서관
bedroom,침실
living_room,거실
kitchen,주방
balcony,발코니 / 베란다
rooftop,옥상
park,공원
forest,숲 / 숲속
woods,우거진 숲
mountain,산
beach,해변 / 바닷가
ocean,바다
lake,호수
river,강
waterfall,폭포
field,들판 / 초원
flower_field,꽃밭
garden,정원
castle,성 / 고성
ruins,유적 / 폐허
temple,사원 / 신전
shrine,신사
church,교회 / 성당
train_station,기차역
subway,지하철
sky,하늘
blue_sky,푸른 하늘 / 맑은 하늘
cloudy_sky,흐린 하늘
sunset,노을 / 석양
sunrise,일출 / 해돋이
twilight,황혼 / 해질녘
night,밤 / 야간
night_sky,밤하늘
starry_sky,별이 빛나는 밤하늘
milky_way,은하수
moon,달
full_moon,보름달
crescent_moon,초승달
clouds,구름
sunlight,햇빛
sunbeams,햇살 줄기
lens_flare,렌즈 플레어
rain,비 / 비 오는 날
raining,비가 내리는 중
wet,젖음
snow,눈 / 설경
snowing,눈 내림
cherry_blossoms,벚꽃
sakura,벚꽃잎
autumn_leaves,단풍잎
falling_petals,흩날리는 꽃잎
wind,바람
fire,불 / 화염
sparks,불꽃 / 스파크
magic,마법 / 마법 효과
glowing,빛나는 / 발광
neon_lights,네온사인 / 네온 조명
lantern,등불 / 랜턴
candlelight,촛불
fog,안개
mist,물안개
steam,수증기 / 김
smoke,연기
water,물
reflection,반사 / 수면 반사
shadow,그림자
window,창문
stained_glass,스테인드글라스
simple_background,단순한 배경
white_background,흰 배경
black_background,검은 배경
gradient_background,그라데이션 배경
blurry_background,흐린 배경
detailed_background,정교한 배경
lowres,저해상도 (네거티브)
bad_anatomy,신체 비율 오류 (네거티브)
bad_hands,손가락 깨짐 (네거티브)
extra_digits,손가락 많음 (네거티브)
missing_fingers,손가락 부족 (네거티브)
fused_fingers,손가락 붙음 (네거티브)
text,텍스트 제거 (네거티브)
watermark,워터마크 제거 (네거티브)
signature,서명 제거 (네거티브)
username,아이디 제거 (네거티브)
blurry,흐림 (네거티브)
cropped,잘림 (네거티브)
worst_quality,최악 화질 (네거티브)
low_quality,저화질 (네거티브)
normal_quality,보통 화질 (네거티브)
jpeg_artifacts,JPEG 압축 노이즈 (네거티브)
ugly,못생김 / 뭉개짐 (네거티브)
duplicate,중복 (네거티브)
deformed,변형 / 일그러짐 (네거티브)
mutation,기형 (네거티브)
out_of_frame,프레임 벗어남 (네거티브)`;

function hasHangul(str: string): boolean {
  return /[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(str);
}

function splitCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/**
 * Decodes uploaded CSV bytes with automatic UTF-8 (with/without BOM) and Korean EUC-KR/CP949 fallback.
 */
export function decodeKoreanCsvBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Fallback to Windows Korean CP949 / EUC-KR
    try {
      return new TextDecoder('euc-kr').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export function parseKoreanTagCsv(csvText: string): KoreanTagEntry[] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const seen = new Map<string, KoreanTagEntry>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#')) continue;
    const cols = splitCsvRow(raw);
    if (cols.length === 0) continue;

    // Skip obvious header line
    if (
      i === 0 &&
      /^(tag|english|en|name|키워드|태그)$/i.test(cols[0]) &&
      cols.length >= 2 &&
      /^(ko|kr|korean|translation|meaning|한국어|번역|뜻|설명|category)$/i.test(cols[1])
    ) {
      continue;
    }

    let rawEn = '';
    let ko = '';

    if (cols.length === 1) {
      rawEn = cols[0];
    } else {
      // Handle Danbooru 4-col format: tag,category,post_count,aliases/korean
      const isDanbooruNumeric =
        cols.length >= 4 && /^\d+$/.test(cols[1]) && /^\d+$/.test(cols[2]);
      if (isDanbooruNumeric) {
        rawEn = cols[0];
        ko = cols.slice(3).join(', ').trim();
      } else if (hasHangul(cols[0]) && !hasHangul(cols[1])) {
        // Reversed format: 한국어,english_tag
        ko = cols[0];
        rawEn = cols[1];
      } else {
        // Standard format: english_tag,한국어 설명
        rawEn = cols[0];
        ko = cols[1];
      }
    }

    const rawTag = rawEn.trim();
    if (!rawTag) continue;
    const tag = rawTag.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const key = tag.toLowerCase();
    const entry: KoreanTagEntry = {
      tag,
      rawTag,
      ko: ko.trim(),
      searchKo: ko.trim().toLowerCase().replace(/\s+/g, ''),
      searchEn: `${key} ${rawTag.toLowerCase()}`,
    };
    seen.set(key, entry);
  }

  return Array.from(seen.values());
}

interface StoredKoreanCsvRecord {
  csvText: string;
  fileName: string;
}

export async function loadActiveKoreanTagDictionaryAsync(): Promise<{
  entries: KoreanTagEntry[];
  meta: KoreanTagDictionaryMeta;
}> {
  const fromIdb = await idbGetValue<StoredKoreanCsvRecord>(PERSIST_KEYS.KOREAN_TAG_CSV);
  if (fromIdb?.csvText && fromIdb.csvText.trim()) {
    const parsed = parseKoreanTagCsv(fromIdb.csvText);
    if (parsed.length > 0) {
      return {
        entries: parsed,
        meta: {
          count: parsed.length,
          isCustom: true,
          fileName: fromIdb.fileName || '사용자_한국어_태그.csv',
        },
      };
    }
  }
  return loadActiveKoreanTagDictionary();
}

export function loadActiveKoreanTagDictionary(): {
  entries: KoreanTagEntry[];
  meta: KoreanTagDictionaryMeta;
} {
  try {
    const customCsv = localStorage.getItem(STORAGE_KEY_CUSTOM_CSV);
    const metaRaw = localStorage.getItem(STORAGE_KEY_CUSTOM_META);
    if (customCsv && customCsv.trim()) {
      const parsed = parseKoreanTagCsv(customCsv);
      if (parsed.length > 0) {
        let fileName = '사용자_한국어_태그.csv';
        if (metaRaw) {
          try {
            const parsedMeta = JSON.parse(metaRaw) as { fileName?: string };
            if (parsedMeta.fileName) fileName = parsedMeta.fileName;
          } catch {
            // ignore
          }
        }
        return {
          entries: parsed,
          meta: { count: parsed.length, isCustom: true, fileName },
        };
      }
    }
  } catch {
    // ignore storage errors
  }

  const builtin = parseKoreanTagCsv(BUILTIN_KOREAN_DANBOORU_CSV);
  return {
    entries: builtin,
    meta: { count: builtin.length, isCustom: false, fileName: 'danbooru_ko.csv (기본 내장)' },
  };
}

export function saveCustomKoreanTagCsv(
  csvText: string,
  fileName: string
): { entries: KoreanTagEntry[]; meta: KoreanTagDictionaryMeta } {
  const entries = parseKoreanTagCsv(csvText);
  if (entries.length === 0) {
    throw new Error('CSV에서 유효한 태그를 찾지 못했습니다. (예: long_hair,긴 머리)');
  }
  // Always persist full unlimited CSV in IndexedDB (even 50MB+ 100k+ tag files)
  void idbSetValue(PERSIST_KEYS.KOREAN_TAG_CSV, {
    csvText,
    fileName,
  } satisfies StoredKoreanCsvRecord);
  // Best-effort fast sync mirror in localStorage when small
  try {
    if (csvText.length < 1_500_000) {
      localStorage.setItem(STORAGE_KEY_CUSTOM_CSV, csvText);
      localStorage.setItem(STORAGE_KEY_CUSTOM_META, JSON.stringify({ fileName }));
    } else {
      localStorage.removeItem(STORAGE_KEY_CUSTOM_CSV);
      localStorage.setItem(STORAGE_KEY_CUSTOM_META, JSON.stringify({ fileName }));
    }
  } catch {
    // IndexedDB holds the complete file safely
  }
  return {
    entries,
    meta: { count: entries.length, isCustom: true, fileName },
  };
}

export function resetKoreanTagDictionary(): {
  entries: KoreanTagEntry[];
  meta: KoreanTagDictionaryMeta;
} {
  void idbDeleteValue(PERSIST_KEYS.KOREAN_TAG_CSV);
  try {
    localStorage.removeItem(STORAGE_KEY_CUSTOM_CSV);
    localStorage.removeItem(STORAGE_KEY_CUSTOM_META);
  } catch {
    // ignore
  }
  const builtin = parseKoreanTagCsv(BUILTIN_KOREAN_DANBOORU_CSV);
  return {
    entries: builtin,
    meta: { count: builtin.length, isCustom: false, fileName: 'danbooru_ko.csv (기본 내장)' },
  };
}

export function exportActiveKoreanTagCsv(entries: KoreanTagEntry[]): string {
  const lines = entries.map((e) => {
    const safeTag = e.rawTag.includes(',') ? `"${e.rawTag.replace(/"/g, '""')}"` : e.rawTag;
    const safeKo = e.ko.includes(',') ? `"${e.ko.replace(/"/g, '""')}"` : e.ko;
    return safeKo ? `${safeTag},${safeKo}` : safeTag;
  });
  return '\uFEFF' + lines.join('\n');
}

/**
 * Extracts the active comma-delimited token right before the cursor (or end of prompt).
 */
export function extractActiveTagToken(text: string): {
  prefix: string;
  token: string;
} {
  const lastComma = Math.max(text.lastIndexOf(','), text.lastIndexOf('\n'));
  if (lastComma === -1) {
    return { prefix: '', token: text.trim() };
  }
  return {
    prefix: text.slice(0, lastComma + 1),
    token: text.slice(lastComma + 1).trim(),
  };
}

/**
 * Searches the active Korean CSV tag dictionary with space-insensitive Korean matching
 * and prefix-prioritized English tag matching.
 */
export function searchKoreanTags(
  entries: KoreanTagEntry[],
  rawQuery: string,
  limit = 10
): KoreanTagEntry[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const qCompact = q.replace(/\s+/g, '');
  const queryIsKorean = hasHangul(q);

  const exactMatches: KoreanTagEntry[] = [];
  const prefixMatches: KoreanTagEntry[] = [];
  const containsMatches: KoreanTagEntry[] = [];

  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    if (queryIsKorean) {
      if (!item.searchKo) continue;
      if (item.searchKo === qCompact) {
        exactMatches.push(item);
      } else if (item.searchKo.startsWith(qCompact)) {
        prefixMatches.push(item);
      } else if (item.searchKo.includes(qCompact)) {
        containsMatches.push(item);
      }
    } else {
      const enLower = item.tag.toLowerCase();
      if (enLower === q || item.rawTag.toLowerCase() === q) {
        exactMatches.push(item);
      } else if (enLower.startsWith(q) || item.rawTag.toLowerCase().startsWith(q)) {
        prefixMatches.push(item);
      } else if (item.searchEn.includes(q) || item.searchKo.includes(qCompact)) {
        containsMatches.push(item);
      }
    }
    if (exactMatches.length + prefixMatches.length >= limit * 2) break;
  }

  return [...exactMatches, ...prefixMatches, ...containsMatches].slice(0, limit);
}

/**
 * Replaces the trailing partial token with the selected English Danbooru tag + ", ".
 */
export function applySelectedTagToPrompt(currentText: string, selectedTag: string): string {
  const { prefix } = extractActiveTagToken(currentText);
  const cleanPrefix = prefix.trimEnd();
  if (!cleanPrefix) {
    return `${selectedTag}, `;
  }
  return `${cleanPrefix} ${selectedTag}, `;
}

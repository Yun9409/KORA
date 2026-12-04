import type { AppLanguage } from '../types/studio';

type ForeignLang = Exclude<AppLanguage, 'ko'>;
type PhraseMap = Record<string, [string, string, string, string]>; // [en, ja, zh, fr]

const LANG_INDEX: Record<ForeignLang, number> = {
  en: 0,
  ja: 1,
  zh: 2,
  fr: 3,
};

/**
 * High-coverage Korean -> [EN, JA, ZH, FR] UI dictionary for automatic app-wide localization
 * across all modules (Home, Settings, Local Models, Chat, Group Chat, LTM, Image Studio,
 * Workshop, RPG Maker, Locale Emulator, Cartridge Vault).
 * Sorted by descending key length at runtime so longer exact phrases match before short tokens.
 */
const PHRASES: PhraseMap = {
  // Brand & Top-Level Modules
  'Kora Studio': ['Kora Studio', 'Kora Studio', 'Kora Studio', 'Kora Studio'],
  '코라 스튜디오': ['Kora Studio', 'Kora Studio', 'Kora Studio', 'Kora Studio'],
  'Lite Chat': ['Lite Chat', 'Lite Chat', 'Lite Chat', 'Lite Chat'],
  '라이트 채팅': ['Lite Chat', 'Lite Chat', 'Lite Chat', 'Lite Chat'],
  '그룹 채팅': ['Group Chat', 'グループチャット', '群聊', 'Group Chat'],
  '장기기억': ['Memory (LTM)', '長期記憶 (LTM)', '长期记忆 (LTM)', 'Mémoire (LTM)'],
  '통합 갤러리': ['Unified Gallery', '統合ギャラリー', '统一图库', 'Galerie'],
  'WebUI 브라우저': ['WebUI Browser', 'WebUI ブラウザ', 'WebUI 浏览器', 'WebUI Browser'],
  '웹UI 브라우저': ['WebUI Browser', 'WebUI ブラウザ', 'WebUI 浏览器', 'WebUI Browser'],
  '캐릭터 공방': ['Character Workshop', 'キャラクター工房', '角色工坊', 'Character Workshop'],
  '게임 플레이어': ['Game Player', 'ゲームプレイヤー', '游戏播放器', 'Game Player'],
  '로케일': ['Locale', 'ロケール', 'Locale', 'Locale'],
  '로케일 설정': ['Locale', 'ロケール', 'Locale', 'Locale'],
  '모듈 관리': ['Manage Modules', 'モジュール管理', '模块管理', 'Gérer les modules'],
  '표시할 모듈이 없습니다': ['No modules active', '表示中のモジュールがありません', '暂无显示的模块', 'Aucun module actif'],
  '시스템 모니터': ['System Monitor', 'システムモニター', '系统监视器', 'Moniteur système'],

  // Module Subtitles
  '캐릭터 채팅': ['Character Chat', 'キャラクターチャット', '角色聊天', 'Chat Personnages'],
  '로컬 이미지 생성': ['Local Image Gen', 'ローカル画像生成', '本地图像生成', "Génération d'images locale"],
  '온디바이스 이미지 생성': ['Local Image Gen', 'ローカル画像生成', '本地图像生成', "Génération d'images locale"],
  'ComfyUI · Forge 접속': ['ComfyUI · Forge', 'ComfyUI・Forge', 'ComfyUI · Forge', 'ComfyUI · Forge'],
  'Nightmare · WebUI 결과물': ['Nightmare · WebUI Outputs', 'Nightmare・WebUI 画像', 'Nightmare · WebUI 作品', 'Nightmare · WebUI'],
  'Nightmare · WebUI 결과물 자동 수집': ['Auto-collect Nightmare & WebUI outputs', 'Nightmare・WebUI 画像を自動収集', '自动收集 Nightmare 与 WebUI 作品', 'Collecte auto Nightmare & WebUI'],
  '나이트메어 · 웹UI 결과물': ['Nightmare · WebUI Outputs', 'Nightmare・WebUI 画像', 'Nightmare · WebUI 作品', 'Nightmare · WebUI'],
  '카드 · 로어북 · 세계관': ['Cards · Lorebook · Worlds', 'カード・Lorebook・世界観', '角色卡 · Lorebook · 世界观', 'Cards · Lorebook · Worlds'],
  '다중 캐릭터 대화': ['Multi-character Chat', '複数キャラクター会話', '多角色群聊', 'Chat multi-personnages'],
  'LTM 기억 그래프': ['LTM Memory Graph', 'LTM 記憶グラフ', 'LTM 记忆图谱', 'Graphe LTM'],
  '대화 기억 그래프': ['Memory Graph', '記憶グラフ', '对话记忆图谱', 'Graphe LTM'],
  'MV · MZ · Tyrano · HTML5': ['MV · MZ · Tyrano · HTML5', 'MV・MZ・Tyrano・HTML5', 'MV · MZ · Tyrano · HTML5', 'MV · MZ · Tyrano · HTML5'],
  'MV · MZ · Tyrano · HTML5 · 치트 · 번역': ['MV · MZ · Tyrano · HTML5 · Cheats · Translation', 'MV・MZ・Tyrano・HTML5・チート・翻訳', 'MV · MZ · Tyrano · HTML5 · 金手指 · 翻译', 'MV · MZ · Tyrano · HTML5 · Cheats · Traduction'],
  '인코딩 · 문자 깨짐 복구': ['Encoding · Filename Repair', '文字コード・文字化け修復', '编码转换 · 乱码修复', 'Encodage · Réparation'],
  '1:1 빠른 채팅': ['Quick 1:1 Chat', '1対1クイックチャット', '1对1 快速聊天', 'Chat 1:1 rapide'],

  // Common Buttons & Statuses
  '연결된 모델 없음': ['No model connected', '接続中のモデルなし', '未连接模型', 'Aucun modèle connecté'],
  '로컬 모델 선택': ['Select local model', 'ローカルモデル選択', '选择本地模型', 'Choisir un modèle local'],
  '로컬 모델 또는 API를 연결하세요': [
    'Connect a local model or API',
    'ローカルモデルまたはAPIを接続してください',
    '请连接本地模型或 API',
    'Connectez un modèle local ou une API',
  ],
  '로컬 모델 추가 또는 API 연결': [
    'Add local model or connect API',
    'ローカルモデル追加またはAPI接続',
    '添加本地模型或连接 API',
    'Ajouter un modèle local ou une API',
  ],
  '모델 선택...': ['Select model...', 'モデルを選択...', '选择模型...', 'Choisir un modèle...'],
  '로컬 모델': ['Local Models', 'ローカルモデル', '本地模型', 'Modèles locaux'],
  '기기 상태': ['Device Status', '端末ステータス', '设备状态', "État de l'appareil"],
  '추론 엔진': ['Inference Engines', '推論エンジン', '推理引擎', "Moteurs d'inférence"],
  '메모리 · CPU': ['RAM · CPU', 'メモリ・CPU', '内存 · CPU', 'RAM · CPU'],
  '저장공간 · 권한': ['Storage · Permissions', 'ストレージ・権限', '存储 · 权限', 'Stockage · Autorisations'],
  '준비됨': ['Ready', '準備完了', '就绪', 'Prêt'],
  '미포함': ['Not bundled', '未収録', '未包含', 'Non inclus'],
  '허용': ['Granted', '許可済み', '已授权', 'Autorisé'],
  '미허용': ['Denied', '未許可', '未授权', 'Refusé'],
  '미연결': ['Disconnected', '未接続', '未连接', 'Déconnecté'],
  '웹 미리보기 모드': ['Web Preview Mode', 'Webプレビューモード', '网页预览模式', 'Mode aperçu Web'],
  '엔진 및 메모리 상태 확인': [
    'Inspect engine and RAM status',
    'エンジンとメモリの状態を確認',
    '查看引擎与内存状态',
    'Vérifier les moteurs et la RAM',
  ],

  // Settings Sections & Common Controls
  '로컬 모델 관리 (LLM · 이미지)': [
    'Local Model Manager (LLM & Image)',
    'ローカルモデル管理（LLM・画像）',
    '本地模型管理（LLM · 图像）',
    'Gestion des modèles locaux (LLM & Image)',
  ],
  '구성요소 자동 업데이트': [
    'Component Auto-Updater',
    'コンポーネント自動アップデート',
    '组件自动更新',
    'Mise à jour auto. des composants',
  ],
  '최신 구성요소 자동 업데이트': [
    'Check & Update Components',
    '最新コンポーネントを自動更新',
    '一键检查并更新组件',
    'Vérifier et mettre à jour',
  ],
  '지금 새로고침하여 반영': [
    'Reload Now to Apply',
    '今すぐ再読み込みして反映',
    '立即刷新生效',
    'Recharger pour appliquer',
  ],
  '업데이트 서버 URL 고급 설정': [
    'Advanced Update Server URL',
    '更新サーバーURLの詳細設定',
    '更新服务器 URL 高级设置',
    'URL du serveur de mise à jour',
  ],
  '업데이트 매니페스트 URL 닫기': [
    'Hide Manifest URL',
    'マニフェストURLを閉じる',
    '收起更新清单 URL',
    'Masquer l’URL du manifeste',
  ],
  'OTA 해제 · 내장 버전 복원': [
    'Reset OTA · Restore Bundled',
    'OTA解除・内蔵版を復元',
    '清除 OTA · 恢复内置版本',
    'Réinitialiser OTA · Restaurer intégré',
  ],
  '채팅 출력 색상 설정 (RisuAI 스타일)': [
    'Chat Text Colors (RisuAI Style)',
    'チャット出力カラー設定（RisuAI風）',
    '聊天文本配色设置（RisuAI 风格）',
    'Couleurs du texte de chat (Style RisuAI)',
  ],
  'API 연결 (OpenRouter · OpenAI 호환)': [
    'API Connection (OpenRouter · OpenAI Compatible)',
    'API接続（OpenRouter・OpenAI互換）',
    'API 连接（OpenRouter · OpenAI 兼容）',
    'Connexion API (OpenRouter · OpenAI)',
  ],
  '이미지 생성 API 연결': [
    'Image Generation API Connection',
    '画像生成API接続',
    '图像生成 API 连接',
    "Connexion API d'image",
  ],
  'RisuP 프리셋 (전역 · 채팅 · 캐릭터 공방 연동)': [
    'Global RisuP Presets (Chat & Workshop Sync)',
    'RisuPプリセット（チャット・工房連携）',
    '全局 RisuP 预设（聊天与工坊同步）',
    'Préréglages RisuP globaux (Chat & Atelier)',
  ],
  '컨텍스트 · 온디바이스 로더 · KV 캐시 · 가속': [
    'Context · On-Device Loader · KV Cache · Acceleration',
    'コンテキスト・オンデバイスローダー・KVキャッシュ・高速化',
    '上下文 · 本地加载器 · KV 缓存 · 硬件加速',
    'Contexte · Chargeur local · Cache KV · Accélération',
  ],
  '챗 템플릿 · 시스템 역할 · 추론(Thinking) 제어': [
    'Chat Template · System Role · Thinking Control',
    'チャットテンプレート・システム役割・推論(Thinking)制御',
    '对话模板 · 系统角色 · 思考 (Thinking) 控制',
    'Modèle de chat · Rôle système · Contrôle Thinking',
  ],
  '기본 샘플링 파라미터': [
    'Basic Sampling Parameters',
    '基本サンプリングパラメータ',
    '基础采样参数',
    'Paramètres d’échantillonnage de base',
  ],
  '고급 샘플링 파라미터 (DRY · XTC · Mirostat · DynaTemp)': [
    'Advanced Sampling (DRY · XTC · Mirostat · DynaTemp)',
    '詳細サンプリング（DRY・XTC・Mirostat・DynaTemp）',
    '高级采样参数（DRY · XTC · Mirostat · DynaTemp）',
    'Échantillonnage avancé (DRY · XTC · Mirostat · DynaTemp)',
  ],
  '백업 · 복원 · 데이터 초기화': [
    'Backup · Restore · Reset Data',
    'バックアップ・復元・データ初期化',
    '备份 · 恢复 · 数据重置',
    'Sauvegarde · Restauration · Réinitialisation',
  ],
  '연결 확인 · 모델 목록 불러오기': [
    'Test Connection & Fetch Models',
    '接続確認・モデル一覧を取得',
    '测试连接并获取模型列表',
    'Tester et récupérer les modèles',
  ],
  '모델 목록 조회 중...': [
    'Fetching models...',
    'モデル一覧を取得中...',
    '正在获取模型列表...',
    'Récupération des modèles...',
  ],
  '전체 백업 내보내기 (.json)': [
    'Export Full Backup (.json)',
    'フルバックアップをエクスポート (.json)',
    '导出完整备份 (.json)',
    'Exporter la sauvegarde (.json)',
  ],
  '백업 파일에서 복원': [
    'Restore from Backup',
    'バックアップから復元',
    '从备份文件恢复',
    'Restaurer une sauvegarde',
  ],
  '대화 기록 초기화': [
    'Clear Chat History',
    'チャット履歴を初期化',
    '清空聊天记录',
    'Effacer l’historique',
  ],
  '저장된 API 키 삭제': [
    'Clear Saved API Keys',
    '保存済みAPIキーを削除',
    '清除已保存的 API 密钥',
    'Effacer les clés API',
  ],
  '샘플링 기본값 복원': [
    'Reset Sampling Defaults',
    'サンプリング設定を初期化',
    '重置采样默认值',
    'Réinitialiser l’échantillonnage',
  ],

  // Loader & Hardware Acceleration
  'llama.cpp (.gguf) 하드웨어 가속 백엔드': [
    'llama.cpp (.gguf) Hardware Accelerator',
    'llama.cpp (.gguf) ハードウェアアクセラレーター',
    'llama.cpp (.gguf) 硬件加速后端',
    'Accélérateur matériel llama.cpp (.gguf)',
  ],
  '자동 (NPU·GPU)': ['Auto (NPU·GPU)', '自動 (NPU・GPU)', '自动 (NPU·GPU)', 'Auto (NPU·GPU)'],
  'CPU 전용': ['CPU Only', 'CPU専用', '仅 CPU', 'CPU uniquement'],
  '컨텍스트 크기 (-c / maxNumTokens)': [
    'Context Size (-c / maxNumTokens)',
    'コンテキスト長 (-c / maxNumTokens)',
    '上下文长度 (-c / maxNumTokens)',
    'Taille du contexte (-c / maxNumTokens)',
  ],
  'KV 캐시 K 양자화 (-ctk)': [
    'KV Cache K Quantization (-ctk)',
    'KVキャッシュ K量子化 (-ctk)',
    'KV 缓存 K 量化 (-ctk)',
    'Quantification Cache KV K (-ctk)',
  ],
  'KV 캐시 V 양자화 (-ctv)': [
    'KV Cache V Quantization (-ctv)',
    'KVキャッシュ V量子化 (-ctv)',
    'KV 缓存 V 量化 (-ctv)',
    'Quantification Cache KV V (-ctv)',
  ],
  '생성 스레드 (-t)': ['Gen Threads (-t)', '生成スレッド (-t)', '生成线程 (-t)', 'Threads gén. (-t)'],
  '배치 스레드 (-tb)': ['Batch Threads (-tb)', 'バッチスレッド (-tb)', '批处理线程 (-tb)', 'Threads lot (-tb)'],
  'GPU 레이어 (-ngl, -1=자동)': [
    'GPU Layers (-ngl, -1=Auto)',
    'GPUレイヤー (-ngl, -1=自動)',
    'GPU 层数 (-ngl, -1=自动)',
    'Couches GPU (-ngl, -1=Auto)',
  ],
  '논리 배치 크기 (-b)': ['Logical Batch (-b)', '論理バッチ (-b)', '逻辑批次 (-b)', 'Lot logique (-b)'],
  '물리 uBatch (-ub)': ['Physical uBatch (-ub)', '物理uBatch (-ub)', '物理微批次 (-ub)', 'uBatch physique (-ub)'],
  'mmap 메모리 매핑 사용': ['Use mmap Memory Mapping', 'mmapメモリマッピングを使用', '启用 mmap 内存映射', 'Utiliser mmap'],
  'mlock RAM 고정 (--mlock)': ['Lock Model in RAM (--mlock)', 'mlockでRAM固定 (--mlock)', 'mlock 锁定内存 (--mlock)', 'Verrouiller en RAM (--mlock)'],
  'Context Shift 자동 슬라이딩': ['Auto Context Shift', 'Context Shift 自動スライド', 'Context Shift 自动滑动', 'Context Shift auto'],
  '프롬프트 KV 캐시 재사용 (cache_prompt)': [
    'Reuse Prompt KV Cache (cache_prompt)',
    'KVキャッシュ再利用 (cache_prompt)',
    '复用 KV 缓存 (cache_prompt)',
    'Réutiliser Cache KV (cache_prompt)',
  ],

  // Granular General & Advanced Settings
  '앱 서체 (글꼴)': ['App Font', 'アプリフォント', '应用字体', 'Police de l’app'],
  '서체 파일 선택': ['Select Font File', 'フォント選択', '选择字体文件', 'Choisir police'],
  '기기 시스템 서체 (자동)': ['Device System Font (Auto)', '端末システムフォント（自動）', '设备系统字体（自动）', 'Police système (Auto)'],
  'UI 글래스 투명도': ['Liquid Glass Opacity', 'グラス透明度', '液态玻璃透明度', 'Opacité Liquid Glass'],
  '투명 글래스': ['Crystal Glass', 'クリスタル', '通透玻璃', 'Cristal'],
  '균형': ['Balanced', 'バランス', '均衡', 'Équilibré'],
  '선명하게': ['Crisp / Solid', 'くっきり', '清晰', 'Solide'],
  '채팅 화면 · 입력': ['Chat Display & Input', 'チャット表示・入力', '聊天显示与输入', 'Affichage & Saisie Chat'],
  '대화 글자 크기': ['Chat Font Size', '文字サイズ', '字体大小', 'Taille du texte'],
  '대화 줄 간격': ['Line Height', '行間', '行高', 'Interligne'],
  '말풍선 너비': ['Bubble Width', '吹き出し幅', '气泡宽度', 'Largeur des bulles'],
  '좁게': ['Compact', '狭め', '紧凑', 'Compact'],
  '보통': ['Normal', '標準', '标准', 'Normal'],
  '넓게': ['Wide', '広め', '宽松', 'Large'],
  'Enter 키로 바로 전송': ['Enter to Send', 'Enterで送信', '按 Enter 发送', 'Entrée pour envoyer'],
  '스트리밍 중 자동 스크롤': ['Auto-scroll During Stream', 'ストリーミング自動スクロール', '流式输出自动滚动', 'Défilement auto'],
  '추론 과정(Thinking) 자동 펼치기': ['Auto-expand Thinking', 'Thinking 自動展開', '自动展开 Thinking', 'Déplier Thinking auto'],
  '메시지 시간 표시': ['Show Timestamps', '時刻を表示', '显示时间戳', 'Afficher l’heure'],
  '응답 모델명 배지 표시': ['Show Model Badge', 'モデル名を表示', '显示模型标识', 'Badge modèle'],
  '메시지 삭제 전 확인': ['Confirm Before Delete', '削除前に確認', '删除前确认', 'Confirmer suppression'],
  '스트리밍 · 연결 · 진단': ['Streaming · Connection · Diagnostics', 'ストリーミング・接続・診断', '流式传输 · 连接 · 诊断', 'Streaming · Connexion · Diagnostic'],
  '실시간 SSE 스트리밍 (stream)': ['Live SSE Streaming (stream)', 'SSE ストリーミング (stream)', '实时 SSE 流式输出 (stream)', 'Streaming SSE en direct'],
  'Android Vulkan 안전 모드': ['Android Vulkan Safe Mode', 'Android Vulkan セーフモード', 'Android Vulkan 安全模式', 'Mode sûr Android Vulkan'],
  '초기 응답 대기 (초)': ['Request Timeout (sec)', '応答タイムアウト（秒）', '请求超时（秒）', 'Délai initial (s)'],
  '스트림 무응답 제한 (초)': ['Stream Idle Timeout (sec)', '無応答タイムアウト（秒）', '流式空闲超时（秒）', 'Délai inactivité (s)'],
  '병렬 슬롯 (--parallel)': ['Parallel Slots (--parallel)', '並列スロット (--parallel)', '并发槽位 (--parallel)', 'Slots parallèles (--parallel)'],
  '상태 · 로그 새로고침': ['Refresh Status & Logs', '状態・ログ更新', '刷新状态与日志', 'Actualiser état & logs'],
  '배경화면': ['Wallpaper', '壁紙', '壁纸', 'Fond d’écran'],
  '배경 어둡기': ['Wallpaper Dim', '背景の暗さ', '背景暗度', 'Assombrissement'],
  '추론 과정 보기': ['Show Thinking', 'Thinking を表示', '查看 Thinking', 'Voir Thinking'],
  '추론 과정 숨기기': ['Hide Thinking', 'Thinking を隠す', '隐藏 Thinking', 'Masquer Thinking'],

  // Local Models View
  '기기 모델 폴더 스캔': ['Scan Device Models', '端末モデルをスキャン', '扫描设备模型', 'Scanner les modèles'],
  '모델 파일 직접 선택': ['Pick Model File', 'モデルファイルを選択', '选择模型文件', 'Choisir un fichier modèle'],
  '실행 중인 엔진 언로드': ['Unload Running Engines', '実行中エンジンをアンロード', '卸载运行中的引擎', 'Décharger les moteurs'],
  'HuggingFace 다운로드': ['HuggingFace Download', 'HuggingFaceダウンロード', 'HuggingFace 下载', 'Télécharger HuggingFace'],
  'Civitai 다운로드': ['Civitai Download', 'Civitaiダウンロード', 'Civitai 下载', 'Télécharger Civitai'],
  '전체': ['All', 'すべて', '全部', 'Tout'],
  '이미지': ['Image', '画像', '图像', 'Image'],
  '인코더': ['Encoder', 'エンコーダー', '编码器', 'Encodeur'],

  // Chat & Group Chat
  '새 대화': ['New Chat', '新規チャット', '新建对话', 'Nouveau chat'],
  '새 방': ['New Room', '新規ルーム', '新建群聊', 'Nouveau salon'],
  '메시지 입력...': ['Type a message...', 'メッセージを入力...', '输入消息...', 'Écrire un message...'],
  '전송': ['Send', '送信', '发送', 'Envoyer'],
  '중단': ['Stop', '停止', '停止', 'Arrêter'],
  '재생성': ['Regenerate', '再生成', '重新生成', 'Régénérer'],
  '이어쓰기': ['Continue', '続きを書く', '续写', 'Continuer'],
  '장면 생성': ['Generate Scene', 'シーン生成', '生成场景图', 'Générer scène'],
  '요약': ['Summarize', '要約', '摘要', 'Résumer'],
  '페르소나': ['Persona', 'ペルソナ', '人设', 'Persona'],
  '프리셋': ['Preset', 'Preset', '预设', 'Preset'],
  '로어북': ['Lorebook', 'Lorebook', 'Lorebook', 'Lorebook'],
  '작가의 노트': ["Author's Note", '作者ノート', '作者注', "Note de l'auteur"],
  '세계관 · 규칙': ['Worldview · Rules', '世界観・ルール', '世界观 · 规则', 'Worldview · Rules'],
  '참여자': ['Members', '参加者', '成员', 'Membres'],
  '그룹 채팅 시작': ['Start Group Chat', 'グループチャット開始', '开始群聊', 'Démarrer Group Chat'],
  '첫 그룹방 만들기': ['Create First Group', '最初のグループを作成', '创建首个群聊', 'Créer un groupe'],

  // RPG Maker Player
  '게임 추가': ['Add Game', 'ゲーム追加', '添加游戏', 'Ajouter jeu'],
  'ZIP 가져오기': ['Import ZIP', 'ZIPをインポート', '导入 ZIP', 'Importer ZIP'],
  '폴더 가져오기': ['Import Folder', 'フォルダをインポート', '导入文件夹', 'Importer dossier'],
  '실행': ['Play', 'プレイ', '运行', 'Jouer'],
  '화면 번역': ['Screen OCR', '画面翻訳', '屏幕翻译', 'Screen OCR'],
  '대사 번역': ['Dialogue Translation', 'セリフ翻訳', '对话翻译', 'Traduction dialogues'],
  '치트': ['Cheats', 'チート', '金手指', 'Cheats'],
  '세이브': ['Saves', 'セーブ', '存档', 'Saves'],
  '가상 패드': ['Gamepad', '仮想パッド', '虚拟手柄', 'Gamepad'],
  '실시간 대사 번역 방식': [
    'Live Dialogue Translation Engine',
    'リアルタイムセリフ翻訳方式',
    '实时对话翻译引擎',
    'Moteur de traduction en direct',
  ],
  '로컬 화면 이미지 번역용 mmproj (.gguf)': [
    'Local Screen OCR mmproj (.gguf)',
    'ローカル画面翻訳用 mmproj (.gguf)',
    '本地屏幕图像翻译 mmproj (.gguf)',
    'mmproj local pour OCR (.gguf)',
  ],
  '번역 목표 언어': ['Target Language', '翻訳先の言語', '翻译目标语言', 'Langue cible'],

  // Image / Gallery
  '이미지 생성': ['Generate Image', '画像を生成', '生成图像', 'Générer image'],
  '긍정 프롬프트': ['Positive Prompt', 'ポジティブプロンプト', '正向提示词', 'Prompt positif'],
  '부정 프롬프트': ['Negative Prompt', 'ネガティブプロンプト', '负向提示词', 'Prompt négatif'],
  '갤러리': ['Gallery', 'ギャラリー', '图库', 'Galerie'],
  '해상도': ['Resolution', '解像度', '分辨率', 'Résolution'],
  '스텝': ['Steps', 'Steps', '步数', 'Steps'],
  '시드': ['Seed', 'Seed', 'Seed', 'Seed'],

  // Hardware Monitor & Memory Cleanup
  '실시간 RAM · 기기 온도 모니터': [
    'Live RAM · Thermal Monitor',
    'リアルタイムRAM・温度モニター',
    '实时内存 · 温度监控',
    'Moniteur RAM · Température',
  ],
  '메모리 정리': ['Clean RAM', 'メモリ解放', '清理内存', 'Nettoyer RAM'],
  '정리 중...': ['Cleaning...', '解放中...', '清理中...', 'Nettoyage...'],
  '메모리 정리 완료': ['Memory cleaned', 'メモリ解放完了', '内存清理完成', 'Mémoire nettoyée'],
  '정리 완료': ['Cleaned', '解放完了', '已清理', 'Nettoyé'],
  '실제 RAM 사용량': ['Actual RAM Usage', '実際のRAM使用量', '实际内存使用量', 'Utilisation RAM réelle'],
  '칩(SoC) 온도': ['Chip (SoC) Temp', 'チップ(SoC)温度', '芯片(SoC)温度', 'Temp. puce (SoC)'],
  '기기 온도 센서': ['Device Temp Sensors', '端末温度センサー', '设备温度传感器', 'Capteurs de temp.'],
  '칩 / SoC / CPU / GPU 센서': [
    'Chip / SoC / CPU / GPU Sensors',
    'チップ / SoC / CPU / GPU センサー',
    '芯片 / SoC / CPU / GPU 传感器',
    'Capteurs Puce / SoC / CPU / GPU',
  ],
  '보드 · 스킨 · 배터리 센서': [
    'Board · Skin · Battery Sensors',
    '基板・外装・バッテリーセンサー',
    '主板 · 机身 · 电池传感器',
    'Capteurs Carte · Boîtier · Batterie',
  ],
  '기타 · 보드 · 배터리 센서': [
    'Other · Board · Battery Sensors',
    'その他・基板・バッテリーセンサー',
    '其他 · 主板 · 电池传感器',
    'Autres · Carte · Batterie',
  ],
  '감지된 온도 센서': ['Detected temp sensors', '検出された温度センサー', '检测到的温度传感器', 'Capteurs détectés'],
  '약간 따뜻함': ['Warm', 'やや温かい', '微热', 'Tiède'],
  '발열 주의': ['Moderate Heat', '発熱注意', '中度发热', 'Chaleur modérée'],
  '발열 높음': ['High Heat', '高温', '高度发热', 'Chaleur élevée'],
  '과열 경고': ['Overheating', '過熱警告', '过热警告', 'Surchauffe'],
  '위험 과열': ['Critical Heat', '危険な過熱', '严重过热', 'Surchauffe critique'],
  '정상': ['Normal', '正常', '正常', 'Normal'],
  '배터리': ['Battery', 'バッテリー', '电池', 'Batterie'],
  '확보': ['freed', '解放', '已释放', 'libérés'],

  // Generic UI Words (safe exact / phrase matches)
  '닫기': ['Close', '閉じる', '关闭', 'Fermer'],
  '취소': ['Cancel', 'キャンセル', '取消', 'Annuler'],
  '저장': ['Save', '保存', '保存', 'Enregistrer'],
  '삭제': ['Delete', '削除', '删除', 'Supprimer'],
  '편집': ['Edit', '編集', '编辑', 'Modifier'],
  '완료': ['Done', '完了', '完成', 'Terminé'],
  '복사': ['Copy', 'コピー', '复制', 'Copier'],
  '새로고침': ['Refresh', '更新', '刷新', 'Actualiser'],
  '확인': ['Confirm', '確認', '确认', 'Confirmer'],
  '추가': ['Add', '追加', '添加', 'Ajouter'],
  '해제': ['Eject', '解除', '卸载', 'Retirer'],
  '장착': ['Mount', '装着', '挂载', 'Installer'],
  '기본값': ['Default', 'デフォルト', '默认', 'Par défaut'],
  '자동': ['Auto', '自動', '自动', 'Auto'],
  '설정': ['Settings', '設定', '设置', 'Paramètres'],
  '시스템': ['System', 'システム', '系统', 'Système'],
  '라이트': ['Light', 'ライト', '浅色', 'Clair'],
  '다크': ['Dark', 'ダーク', '深色', 'Sombre'],
  '홈': ['Home', 'ホーム', '主页', 'Accueil'],
};

const EXACT_MAP = new Map<string, [string, string, string, string]>(Object.entries(PHRASES));
const SORTED_ENTRIES = Object.entries(PHRASES).sort((a, b) => b[0].length - a[0].length);
const HAS_HANGUL_RE = /[\uac00-\ud7a3]/;

const originalTextMap = new WeakMap<Text, string>();
const originalAttrMap = new WeakMap<Element, Map<string, string>>();
let activeObserver: MutationObserver | null = null;
let currentLang: AppLanguage = 'ko';
let isApplying = false;

function translateKoreanText(raw: string, lang: AppLanguage): string {
  if (lang === 'ko' || !raw || !HAS_HANGUL_RE.test(raw)) return raw;
  const idx = LANG_INDEX[lang];
  const trimmed = raw.trim();
  const exact = EXACT_MAP.get(trimmed);
  if (exact) {
    return raw.replace(trimmed, exact[idx]);
  }
  let out = raw;
  for (const [ko, translations] of SORTED_ENTRIES) {
    if (ko.length < 2) continue;
    if (out.includes(ko)) {
      out = out.split(ko).join(translations[idx]);
      if (!HAS_HANGUL_RE.test(out)) break;
    }
  }
  return out;
}

function isExemptElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (
    tag === 'SCRIPT' ||
    tag === 'STYLE' ||
    tag === 'CODE' ||
    tag === 'PRE' ||
    tag === 'TEXTAREA' ||
    tag === 'NOSCRIPT'
  ) {
    return true;
  }
  return Boolean(el.closest('[data-no-i18n="true"], [contenteditable="true"]'));
}

function processTextNode(node: Text, lang: AppLanguage): void {
  const parent = node.parentElement;
  if (!parent || isExemptElement(parent)) return;

  if (lang === 'ko') {
    const saved = originalTextMap.get(node);
    if (saved !== undefined && node.nodeValue !== saved) {
      node.nodeValue = saved;
    }
    return;
  }

  const currentVal = node.nodeValue || '';
  if (!originalTextMap.has(node)) {
    if (!HAS_HANGUL_RE.test(currentVal)) return;
    originalTextMap.set(node, currentVal);
  } else if (HAS_HANGUL_RE.test(currentVal)) {
    // React updated this text node to new Korean text; refresh stored source
    originalTextMap.set(node, currentVal);
  }

  const source = originalTextMap.get(node);
  if (!source) return;
  const translated = translateKoreanText(source, lang);
  if (translated !== node.nodeValue) {
    node.nodeValue = translated;
  }
}

const TRANSLATABLE_ATTRS = ['placeholder', 'aria-label', 'title', 'label'] as const;

function processElementAttrs(el: Element, lang: AppLanguage): void {
  if (isExemptElement(el)) return;
  let savedAttrs = originalAttrMap.get(el);

  if (lang === 'ko') {
    if (!savedAttrs) return;
    for (const [attr, orig] of savedAttrs.entries()) {
      if (el.getAttribute(attr) !== orig) {
        el.setAttribute(attr, orig);
      }
    }
    return;
  }

  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (!val) continue;
    if (!savedAttrs) {
      savedAttrs = new Map<string, string>();
      originalAttrMap.set(el, savedAttrs);
    }
    if (!savedAttrs.has(attr)) {
      if (!HAS_HANGUL_RE.test(val)) continue;
      savedAttrs.set(attr, val);
    } else if (HAS_HANGUL_RE.test(val)) {
      savedAttrs.set(attr, val);
    }
    const orig = savedAttrs.get(attr);
    if (!orig) continue;
    const translated = translateKoreanText(orig, lang);
    if (translated !== val) {
      el.setAttribute(attr, translated);
    }
  }
}

function walkSubtree(root: Node, lang: AppLanguage): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text, lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (isExemptElement(el)) return;
  processElementAttrs(el, lang);

  const walker = document.createTreeWalker(
    el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );
  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      processTextNode(cur as Text, lang);
    } else if (cur.nodeType === Node.ELEMENT_NODE) {
      processElementAttrs(cur as Element, lang);
    }
    cur = walker.nextNode();
  }
}

/**
 * Applies app-wide DOM localization cleanly without breaking React reconciliation,
 * restoring original Korean text instantaneously when switching back to `ko`.
 */
export function applyDomI18nLanguage(lang: AppLanguage): void {
  if (typeof document === 'undefined' || !document.body) return;
  currentLang = lang;
  document.documentElement.lang = lang;

  if (activeObserver) {
    activeObserver.disconnect();
    activeObserver = null;
  }

  isApplying = true;
  try {
    walkSubtree(document.body, lang);
  } finally {
    isApplying = false;
  }

  if (lang === 'ko') {
    return;
  }

  activeObserver = new MutationObserver((mutations) => {
    if (isApplying || currentLang === 'ko') return;
    isApplying = true;
    try {
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
          processTextNode(m.target as Text, currentLang);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((n) => walkSubtree(n, currentLang));
        } else if (m.type === 'attributes' && m.target.nodeType === Node.ELEMENT_NODE) {
          processElementAttrs(m.target as Element, currentLang);
        }
      }
    } finally {
      isApplying = false;
    }
  });

  activeObserver.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['placeholder', 'aria-label', 'title', 'label'],
  });
}

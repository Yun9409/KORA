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
 * Workshop, RPG Maker, Locale Emulator, Cartridge Vault, WebUI Browser, Unified Gallery).
 * Sorted by descending key length at runtime so longer exact phrases match before short tokens.
 */
const PHRASES: PhraseMap = {
  // Brand & Top-Level Modules
  'Rona AI': ['Rona AI', 'Rona AI', 'Rona AI', 'Rona AI'],
  'Lana': ['Lana', 'Lana', 'Lana', 'Lana'],
  'Lana (이미지 생성)': ['Lana (Image Gen)', 'Lana (画像生成)', 'Lana (图像生成)', 'Lana (Image)'],
  'Lana (이미지 생성) 열기': ['Open Lana (Image Gen)', 'Lana (画像生成) を開く', '打开 Lana (图像生成)', 'Ouvrir Lana'],
  'Lana 열기': ['Open Lana', 'Lanaを開く', '打开 Lana', 'Ouvrir Lana'],
  '이미지 생성 · 로컬 SD 모델 제어': [
    'Image generation · Local SD model control',
    '画像生成・ローカルSDモデル制御',
    '图像生成 · 本地 SD 模型控制',
    'Génération d’images · Modèles SD locaux',
  ],
  'KORA': ['Rona AI', 'Rona AI', 'Rona AI', 'Rona AI'],
  'Kora Studio': ['Rona AI', 'Rona AI', 'Rona AI', 'Rona AI'],
  '코라 스튜디오': ['Rona AI', 'Rona AI', 'Rona AI', 'Rona AI'],
  '그룹': ['Group', 'グループ', '群聊', 'Groupe'],
  '갤러리': ['Gallery', 'ギャラリー', '图库', 'Galerie'],
  '기억': ['Memory', '記憶', '记忆', 'Mémoire'],
  '게임': ['Games', 'ゲーム', '游戏', 'Jeux'],
  '웹 스튜디오': ['Web Studio', 'Webスタジオ', 'Web 工作台', 'Web Studio'],
  '언어 복구': ['Locale Repair', '文字修復', '乱码修复', 'Réparation Locale'],
  '더보기': ['More', 'その他', '更多', 'Plus'],
  '앱 관리': ['Apps', 'アプリ管理', '应用管理', 'Modules'],
  '워크스페이스': ['Workspace', 'ワークスペース', '工作区', 'Espace'],
  '설치된 앱': ['Installed Apps', '導入済みアプリ', '已安装应用', 'Modules installés'],
  '웹 추가': ['Add Web App', 'Web追加', '添加网页', 'Ajouter Web'],
  '표시할 앱이 없습니다': ['No active apps', '表示中のアプリがありません', '暂无显示的应用', 'Aucun module actif'],
  '앱 관리에서 원하는 기능을 추가하세요': ['Add tools from Apps Manager', 'アプリ管理から機能を追加してください', '在应用管理中添加所需功能', 'Ajoutez des modules depuis le gestionnaire'],
  '모델 미연결': ['No model connected', 'モデル未接続', '未连接模型', 'Aucun modèle'],
  '설정에서 모델이나 API를 연결하세요': ['Connect a local model or API in Settings', '設定からモデルまたはAPIを接続してください', '请在设置中连接本地模型或 API', 'Connectez un modèle ou API dans Paramètres'],
  '캐릭터 롤플레이 채팅': ['Character Roleplay Chat', 'キャラクターチャット', '角色扮演聊天', 'Chat Roleplay'],
  '여러 캐릭터와 함께 대화': ['Chat with multiple characters', '複数キャラクターと会話', '多角色群聊对话', 'Chat multi-personnages'],
  '캐릭터·설정집 제작': ['Build characters & lorebooks', 'キャラ・設定集を作成', '制作角色卡与设定集', 'Créer cartes & lorebooks'],
  '생성 이미지·영상 보관함': ['Saved generated images & videos', '生成画像・動画の保管庫', '生成的图像与视频库', 'Images et vidéos générées'],
  '대화 속 핵심 기억 관리': ['Manage key conversation memories', '会話の重要記憶を管理', '管理对话中的核心记忆', 'Gérer les souvenirs clés'],
  '모바일 게임 실행·번역': ['Play & translate mobile games', 'モバイルゲーム実行・翻訳', '运行并实时翻译游戏', 'Jouer et traduire'],
  'ComfyUI·Forge 원격 접속': ['Connect ComfyUI & Forge', 'ComfyUI・Forge 接続', '远程连接 ComfyUI · Forge', 'Accès ComfyUI · Forge'],
  '깨진 게임 글자·파일명 복구': ['Fix garbled game text & filenames', '文字化け・ファイル名修復', '修复游戏乱码与文件名', 'Réparer encodage & fichiers'],
  '가벼운 1:1 대화': ['Lightweight 1:1 chat', '軽量1対1チャット', '轻量 1 对 1 聊天', 'Chat 1:1 léger'],
  '생성된 이미지와 영상을 한곳에 모아둡니다': ['All generated images and videos in one place', '生成された画像と動画をまとめて管理', '集中管理生成的图像和视频', 'Toutes vos créations au même endroit'],
  '저장된 게임을 바로 실행하고 실시간으로 번역합니다': ['Launch saved games with live AI translation', '保存したゲームをすぐ起動しリアルタイム翻訳', '立即运行已保存游戏并实时翻译', 'Lancez vos jeux avec traduction en direct'],
  '깨진 게임 글자와 파일명을 원래 언어로 복구합니다': ['Restore garbled game text and filenames', '文字化けしたゲーム文字やファイル名を修復します', '将乱码游戏文字与文件名恢复为原语言', 'Restaurez les textes et noms de fichiers'],
  'AI 도우미': ['AI Assistant', 'AIアシスタント', 'AI 助手', 'Assistant IA'],
  '입력한 요청이 전체 생성과 항목별 수정에 함께 반영됩니다.': ['Your prompt applies to both full generation and per-field edits.', '入力した要望は全体生成と各項目修正の両方に反映されます。', '输入的要求会同时应用于整体生成和单项修改。', 'Votre demande s’applique à la création et aux retouches.'],
  'API 연결': ['API Connection', 'API接続', 'API 连接', 'Connexion API'],
  '이미지 생성': ['Image Gen', '画像生成', '图像生成', 'Génération d’images'],
  '로컬 엔진 · 메모리': ['Local Engine · RAM', 'ローカルエンジン・メモリ', '本地引擎 · 内存', 'Moteur local · RAM'],
  '대화 형식 · 추론': ['Chat Format · Thinking', '会話形式・推論', '对话格式 · 推理', 'Format · Raisonnement'],
  '응답 스타일': ['Response Style', '応答スタイル', '响应风格', 'Style de réponse'],
  '세부 응답 제어': ['Fine Sampling', '詳細サンプリング', '精细采样控制', 'Échantillonnage fin'],
  '연결 · 진단': ['Connection · Diagnostics', '接続・診断', '连接 · 诊断', 'Connexion · Diagnostic'],
  '백업 · 초기화': ['Backup · Reset', 'バックアップ・初期化', '备份 · 重置', 'Sauvegarde · Réinitialiser'],
  'Lite Chat': ['Lite Chat', 'Lite Chat', 'Lite Chat', 'Lite Chat'],
  '라이트 채팅': ['Lite Chat', 'Lite Chat', 'Lite Chat', 'Lite Chat'],
  '그룹 채팅': ['Group Chat', 'グループチャット', '群聊', 'Chat de groupe'],
  '장기기억': ['Memory (LTM)', '長期記憶 (LTM)', '长期记忆 (LTM)', 'Mémoire (LTM)'],
  '통합 갤러리': ['Unified Gallery', '統合ギャラリー', '统一图库', 'Galerie unifiée'],
  'WebUI 브라우저': ['WebUI Browser', 'WebUI ブラウザ', 'WebUI 浏览器', 'Navigateur WebUI'],
  '웹UI 브라우저': ['WebUI Browser', 'WebUI ブラウザ', 'WebUI 浏览器', 'Navigateur WebUI'],
  '캐릭터 공방': ['Character Workshop', 'キャラクター工房', '角色工坊', 'Atelier Personnages'],
  '게임 플레이어': ['Game Player', 'ゲームプレイヤー', '游戏播放器', 'Lecteur de jeux'],
  '로케일': ['Locale', 'ロケール', 'Locale', 'Locale'],
  '로케일 설정': ['Locale', 'ロケール', 'Locale', 'Locale'],
  '모듈 관리': ['Manage Modules', 'モジュール管理', '模块管理', 'Gérer les modules'],
  '표시할 모듈이 없습니다': ['No modules active', '表示中のモジュールがありません', '暂无显示的模块', 'Aucun module actif'],
  '시스템 모니터': ['System Monitor', 'システムモニター', '系统监视器', 'Moniteur système'],

  // Module Subtitles
  '캐릭터 채팅': ['Character Chat', 'キャラクターチャット', '角色聊天', 'Chat personnages'],
  '로컬 이미지 생성': ['Local Image Gen', 'ローカル画像生成', '本地图像生成', "Génération d'images locale"],
  '온디바이스 이미지 생성': ['Local Image Gen', 'ローカル画像生成', '本地图像生成', "Génération d'images locale"],
  'ComfyUI · Forge 접속': ['ComfyUI · Forge', 'ComfyUI・Forge', 'ComfyUI · Forge', 'ComfyUI · Forge'],
  'SD · WebUI 결과물': ['SD · WebUI Outputs', 'SD・WebUI 画像', 'SD · WebUI 作品', 'SD · WebUI'],
  'SD · WebUI 결과물 자동 수집': ['Auto-collect SD & WebUI outputs', 'SD・WebUI 画像を自動収集', '自动收集 SD 与 WebUI 作品', 'Collecte auto SD & WebUI'],
  'SD · WebUI 이미지 · 영상 자동 수집': ['Auto-collect SD & WebUI images/videos', 'SD・WebUI 画像・動画を自動収集', '自动收集 SD 与 WebUI 图像和视频', 'Collecte auto images/vidéos'],
  '카드 · 로어북 · 세계관': ['Cards · Lorebook · Worlds', 'カード・Lorebook・世界観', '角色卡 · Lorebook · 世界观', 'Cartes · Lorebook · Mondes'],
  '다중 캐릭터 대화': ['Multi-character Chat', '複数キャラクター会話', '多角色群聊', 'Chat multi-personnages'],
  'LTM 기억 그래프': ['LTM Memory Graph', 'LTM 記憶グラフ', 'LTM 记忆图谱', 'Graphe LTM'],
  '대화 기억 그래프': ['Memory Graph', '記憶グラフ', '对话记忆图谱', 'Graphe LTM'],
  'MV · MZ · Tyrano · HTML5': ['MV · MZ · Tyrano · HTML5', 'MV・MZ・Tyrano・HTML5', 'MV · MZ · Tyrano · HTML5', 'MV · MZ · Tyrano · HTML5'],
  'MV · MZ · Tyrano · HTML5 · 치트 · 번역': ['MV · MZ · Tyrano · HTML5 · Cheats · Translation', 'MV・MZ・Tyrano・HTML5・チート・翻訳', 'MV · MZ · Tyrano · HTML5 · 金手指 · 翻译', 'MV · MZ · Tyrano · HTML5 · Cheats · Traduction'],
  '인코딩 · 문자 깨짐 복구': ['Encoding · Filename Repair', '文字コード・文字化け修復', '编码转换 · 乱码修复', 'Encodage · Réparation'],
  '1:1 빠른 채팅': ['Quick 1:1 Chat', '1対1クイックチャット', '1对1 快速聊天', 'Chat 1:1 rapide'],

  // Home Launcher & Navigation
  '활성 LLM 모델 선택': ['Select Active LLM Model', 'アクティブLLMモデルを選択', '选择当前 LLM 模型', 'Choisir modèle LLM actif'],
  '앞으로 이동': ['Move Forward', '前へ移動', '向前移动', 'Déplacer avant'],
  '뒤로 이동': ['Move Backward', '後ろへ移動', '向后移动', 'Déplacer arrière'],
  '로컬 모델 전환 실패': ['Failed to switch local model', 'ローカルモデルの切替に失敗', '切换本地模型失败', 'Échec du changement de modèle'],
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

  // Local Models View & Model Hub
  '기기 LLM 자동 스캔': ['Auto-scan Device LLMs', '端末LLMを自動スキャン', '自动扫描设备 LLM', 'Scanner LLM locaux'],
  '스캔 중...': ['Scanning...', 'スキャン中...', '扫描中...', 'Analyse...'],
  'LLM 파일 직접 선택': ['Pick LLM File', 'LLMファイルを選択', '手动选择 LLM 文件', 'Choisir fichier LLM'],
  '선택 중...': ['Selecting...', '選択中...', '选择中...', 'Sélection...'],
  '내장 엔진 상태': ['Built-in Engine Status', '内蔵エンジン状態', '内置引擎状态', 'État du moteur intégré'],
  '모델 허브 (Hugging Face)': ['Model Hub (Hugging Face)', 'モデルハブ (Hugging Face)', '模型中心 (Hugging Face)', 'Model Hub (Hugging Face)'],
  '추천 GGUF · Hugging Face 검색 및 다운로드': [
    'Featured GGUF · Search & Download on Hugging Face',
    'おすすめGGUF・Hugging Face検索＆ダウンロード',
    '推荐 GGUF · Hugging Face 搜索与下载',
    'GGUF recommandés · Recherche Hugging Face',
  ],
  '선택됨 · 채팅 열기': ['Selected · Open Chat', '選択中・チャットを開く', '已选 · 打开聊天', 'Sélectionné · Ouvrir chat'],
  '선택됨 (자동 로드)': ['Selected (Auto-load)', '選択中 (自動ロード)', '已选（自动加载）', 'Sélectionné (Auto)'],
  '채팅 모델로 선택 (자동 로드)': ['Select as Chat Model (Auto-load)', 'チャットモデルに設定 (自動ロード)', '设为聊天模型（自动加载）', 'Définir modèle chat (Auto)'],
  'LLM 채팅': ['LLM Chat', 'LLMチャット', 'LLM 聊天', 'Chat LLM'],
  '비전 mmproj': ['Vision mmproj', 'ビジョン mmproj', '视觉 mmproj', 'Vision mmproj'],
  '비전 프로젝터 (mmproj)': ['Vision Projector (mmproj)', 'ビジョンプロジェクター (mmproj)', '视觉投影器 (mmproj)', 'Projecteur Vision (mmproj)'],
  '실행 중 엔진 모두 언로드': ['Unload All Running Engines', '実行中エンジンをすべて解放', '卸载所有运行中的引擎', 'Décharger tous les moteurs'],
  '실행 중인 엔진 언로드': ['Unload Running Engines', '実行中エンジンをアンロード', '卸载运行中的引擎', 'Décharger les moteurs'],
  '언로드 중...': ['Unloading...', 'アンロード中...', '卸载中...', 'Déchargement...'],
  '상태 확인 중...': ['Checking status...', '状態を確認中...', '检查状态中...', 'Vérification...'],
  'Android APK 전용': ['Android APK Only', 'Android APK専用', '仅限 Android APK', 'Android APK uniquement'],
  '대기 중': ['Standby', '待機中', '待命', 'En veille'],
  '저장공간 정리 완료': ['Storage cleaned up', 'ストレージ整理完了', '存储清理完成', 'Stockage nettoyé'],
  '언로드 실패': ['Unload failed', 'アンロード失敗', '卸载失败', 'Échec du déchargement'],
  '권한 요청 실패': ['Permission request failed', '権限リクエストに失敗', '权限请求失败', 'Échec de permission'],
  '기기 스캔 실패': ['Device scan failed', '端末スキャン失敗', '设备扫描失败', 'Échec de l’analyse'],
  '파일 선택 취소됨': ['File selection cancelled', 'ファイル選択をキャンセルしました', '已取消文件选择', 'Sélection annulée'],
  '(앱 전용 폴더로 복사됨)': ['(Copied to app storage)', '(アプリ専用フォルダにコピー済み)', '(已复制到应用专用目录)', '(Copié dans l’app)'],
  '(원본 경로 직접 연결)': ['(Linked original path)', '(元パスを直接リンク)', '(直接链接原路径)', '(Lien direct)'],
  'mmproj 비전 프로젝터 연결됨': ['mmproj Vision Projector Linked', 'mmprojビジョン接続済み', 'mmproj 视觉投影器已连接', 'Projecteur mmproj lié'],
  'mmproj 비전 프로젝터로 연결': ['Link as mmproj Vision Projector', 'mmprojビジョンとして接続', '设为 mmproj 视觉投影器', 'Lier en projecteur mmproj'],
  'LLM 채팅 모델로 전환': ['Switch to LLM Chat Model', 'LLMチャットモデルに切替', '切换为 LLM 聊天模型', 'Basculer en modèle chat'],
  '비전 프로젝터(mmproj)로 용도 전환': ['Switch to Vision Projector (mmproj)', 'mmproj用途に切替', '切换为视觉投影器 (mmproj)', 'Basculer en mmproj'],
  '모델 용도 전환': ['Switch Model Role', 'モデル用途を切替', '切换模型用途', 'Changer le rôle du modèle'],
  '모델 삭제 옵션 열기': ['Open Delete Options', '削除オプションを開く', '打开删除选项', 'Options de suppression'],
  '모델 파일 삭제 또는 목록에서 제거': ['Delete model file or remove from list', 'モデルファイル削除または一覧から除去', '删除模型文件或从列表移除', 'Supprimer fichier ou retirer'],
  '저장된 모델 파일까지 함께 삭제할까요?': ['Also delete the model file from storage?', '保存されたモデルファイル本体も削除しますか？', '是否同时删除设备中的模型文件？', 'Supprimer aussi le fichier du stockage ?'],
  '이 모델을 목록에서 삭제할까요?': ['Remove this model from the list?', 'このモデルを一覧から削除しますか？', '确定从列表中移除该模型吗？', 'Retirer ce modèle de la liste ?'],
  '파일까지 완전 삭제': ['Delete File Completely', 'ファイルごと完全削除', '彻底删除文件', 'Supprimer le fichier'],
  '삭제 중...': ['Deleting...', '削除中...', '删除中...', 'Suppression...'],
  '모델 삭제에 실패했습니다.': ['Failed to delete model.', 'モデルの削除に失敗しました。', '删除模型失败。', 'Échec de suppression du modèle.'],
  '추천 LLM 모델': ['Recommended LLMs', 'おすすめLLMモデル', '推荐 LLM 模型', 'LLM recommandés'],
  'Hugging Face LLM 검색': ['Search Hugging Face LLMs', 'Hugging Face LLM検索', '搜索 Hugging Face LLM', 'Recherche LLM Hugging Face'],
  '언어 모델(LLM) 검색 (예: qwen3 gguf, gemma 3, llama 3.2, exaone, litertlm)...': [
    'Search LLMs (e.g. qwen3 gguf, gemma 4, llama 3.2, litertlm)...',
    'LLM検索（例：qwen3 gguf, gemma 4, litertlm）...',
    '搜索语言模型（如 qwen3 gguf, gemma 4, litertlm）...',
    'Rechercher LLM (ex: qwen3 gguf, gemma 4, litertlm)...',
  ],
  '이미 보유 중 (다시 다운로드)': ['Already Downloaded (Re-download)', '保有済み（再ダウンロード）', '已拥有（重新下载）', 'Déjà présent (Re-télécharger)'],
  '기기에 바로 다운로드 · 자동 등록': ['Download to Device · Auto-register', '端末にダウンロード・自動登録', '直接下载到设备 · 自动注册', 'Télécharger · Enregistrer'],
  '파일 보기': ['View Files', 'ファイル表示', '查看文件', 'Voir les fichiers'],
  '기기 모델 폴더 스캔': ['Scan Device Models', '端末モデルをスキャン', '扫描设备模型', 'Scanner les modèles'],
  '모델 파일 직접 선택': ['Pick Model File', 'モデルファイルを選択', '选择模型文件', 'Choisir un fichier modèle'],
  'HuggingFace 다운로드': ['HuggingFace Download', 'HuggingFaceダウンロード', 'HuggingFace 下载', 'Télécharger HuggingFace'],
  'Civitai 다운로드': ['Civitai Download', 'Civitaiダウンロード', 'Civitai 下载', 'Télécharger Civitai'],

  // Engine Settings View
  '로컬 모델 관리 (LLM · 이미지)': [
    'Local Model Manager (LLM & Image)',
    'ローカルモデル管理（LLM・画像）',
    '本地模型管理（LLM · 图像）',
    'Gestion des modèles locaux (LLM & Image)',
  ],
  '구성요소 자동 업데이트': ['Component Auto-Updater', 'コンポーネント自動アップデート', '组件自动更新', 'Mise à jour auto. des composants'],
  '최신 구성요소 자동 업데이트': ['Check & Update Components', '最新コンポーネントを自動更新', '一键检查并更新组件', 'Vérifier et mettre à jour'],
  '지금 새로고침하여 반영': ['Reload Now to Apply', '今すぐ再読み込みして反映', '立即刷新生效', 'Recharger pour appliquer'],
  '업데이트 서버 URL 고급 설정': ['Advanced Update Server URL', '更新サーバーURLの詳細設定', '更新服务器 URL 高级设置', 'URL du serveur de mise à jour'],
  '업데이트 매니페스트 URL 닫기': ['Hide Manifest URL', 'マニフェストURLを閉じる', '收起更新清单 URL', 'Masquer l’URL du manifeste'],
  'OTA 해제 · 내장 버전 복원': ['Reset OTA · Restore Bundled', 'OTA解除・内蔵版を復元', '清除 OTA · 恢复内置版本', 'Réinitialiser OTA · Restaurer intégré'],
  '채팅 출력 색상 설정 (RisuAI 스타일)': ['Chat Text Colors (RisuAI Style)', 'チャット出力カラー設定（RisuAI風）', '聊天文本配色设置（RisuAI 风格）', 'Couleurs du texte de chat (Style RisuAI)'],
  'API 연결 (OpenRouter · OpenAI 호환)': ['API Connection (OpenRouter · OpenAI Compatible)', 'API接続（OpenRouter・OpenAI互換）', 'API 连接（OpenRouter · OpenAI 兼容）', 'Connexion API (OpenRouter · OpenAI)'],
  '외부 API 연결': ['External API Connection', '外部API接続', '外部 API 连接', 'Connexion API externe'],
  '이미지 생성 연결': ['Image Generation Connections', '画像生成接続', '图像生成连接', 'Connexions Génération d’images'],
  '이미지 생성 API 연결': ['Image Generation API Connection', '画像生成API接続', '图像生成 API 连接', "Connexion API d'image"],
  '기본 이미지 생성 툴 (채팅방 [장면 생성] 연동)': [
    'Default Image Engine (Synced with Chat [Generate Scene])',
    '既定の画像生成ツール（チャット[シーン生成]連携）',
    '默认图像生成工具（联动聊天[生成场景图]）',
    'Moteur d’image par défaut (Synchro [Générer scène])',
  ],
  '채팅 장면 생성에 사용할 기본 툴과 API 키를 설정합니다.': [
    'Configure the default engine and API keys for in-chat scene generation.',
    'チャット内シーン生成に使用する既定ツールとAPIキーを設定します。',
    '设置用于聊天内生成场景图的默认引擎与 API 密钥。',
    'Configurez le moteur par défaut et les clés API pour la génération de scènes.',
  ],
  '로컬 생성 · 노드 그래프': ['Local Gen · Node Graph', 'ローカル生成・ノードグラフ', '本地生成 · 节点图', 'Génération locale · Nœuds'],
  '워크플로우 원격 실행': ['Remote Workflow Execution', 'ワークフロー遠隔実行', '远程工作流执行', 'Exécution de workflow distante'],
  '클라우드 멀티모달 생성': ['Cloud Multimodal Generation', 'クラウドマルチモーダル生成', '云端多模态生成', 'Génération cloud multimodale'],
  'NovelAI 이미지 API': ['NovelAI Image API', 'NovelAI画像API', 'NovelAI 图像 API', 'API Image NovelAI'],
  'OpenAI · Gemini · 사설': ['OpenAI · Gemini · Private', 'OpenAI・Gemini・プライベート', 'OpenAI · Gemini · 私有', 'OpenAI · Gemini · Privé'],
  '키 보기': ['Show Keys', 'キー表示', '显示密钥', 'Afficher clés'],
  '키 숨기기': ['Hide Keys', 'キー非表示', '隐藏密钥', 'Masquer clés'],
  '자동 연결': ['Auto-Linked', '自動接続', '自动连接', 'Connexion auto'],
  '원격 연결 시에만 입력 (선택)': ['Optional for remote connection only', '遠隔接続時のみ入力（任意）', '仅远程连接时填写（可选）', 'Optionnel (connexion distante uniquement)'],
  'OpenRouter 이미지 전용 키 (비워두면 위 LLM 키 공유)': [
    'OpenRouter Image Key (shares LLM key above if blank)',
    'OpenRouter画像専用キー（空欄なら上のLLMキーを共有）',
    'OpenRouter 图像专用密钥（留空则复用上方 LLM 密钥）',
    'Clé image OpenRouter (partage la clé LLM si vide)',
  ],
  '위 OpenRouter LLM 키 자동 공유 중': [
    'Auto-sharing the OpenRouter LLM key above',
    '上のOpenRouter LLMキーを自動共有中',
    '正自动共享上方 OpenRouter LLM 密钥',
    'Partage auto de la clé LLM OpenRouter ci-dessus',
  ],
  '모델 이름 필터 (예: claude, gemini, deepseek, qwen)...': [
    'Filter models (e.g. claude, gemini, deepseek, qwen)...',
    'モデル名フィルター（例：claude, gemini, deepseek, qwen）...',
    '筛选模型名称（如 claude, gemini, deepseek, qwen）...',
    'Filtrer les modèles (ex: claude, gemini, deepseek)...',
  ],
  'RisuP 프리셋 (전역 · 채팅 · 캐릭터 공방 연동)': [
    'Global RisuP Presets (Chat & Workshop Sync)',
    'RisuPプリセット（チャット・工房連携）',
    '全局 RisuP 预设（聊天与工坊同步）',
    'Préréglages RisuP globaux (Chat & Atelier)',
  ],
  '전역 RisuP 프리셋 선택': ['Select Global RisuP Preset', 'グローバルRisuPプリセット選択', '选择全局 RisuP 预设', 'Choisir préréglage RisuP'],
  '프리셋 사용 안 함 (끄기 · 컨텍스트 절약)': [
    'Disable Preset (Off · Save Context)',
    'プリセット無効（オフ・コンテキスト節約）',
    '不使用预设（关闭 · 节省上下文）',
    'Désactiver préréglage (Économise contexte)',
  ],
  '프리셋 적용 해제 (로컬 모델 컨텍스트 절약)': [
    'Clear Preset (Save local model context)',
    'プリセット解除（ローカルモデル節約）',
    '取消预设（节省本地模型上下文）',
    'Désactiver le préréglage',
  ],
  '선택된 프리셋 삭제': ['Delete Selected Preset', '選択したプリセットを削除', '删除所选预设', 'Supprimer le préréglage'],
  '프롬프트 프리셋': ['Prompt Presets', 'プロンプトプリセット', '提示词预设', 'Préréglages prompt'],
  '기본 채팅과 캐릭터 공방에서 공용으로 사용하는 프리셋': [
    'Shared preset for Lite Chat and Character Workshop',
    'Lite Chatとキャラクター工房で共用するプリセット',
    'Lite Chat 与角色工坊共用的默认预设',
    'Préréglage partagé entre Lite Chat et l’Atelier',
  ],
  '커스텀 API 프리셋 삭제': ['Delete Custom API Preset', 'カスタムAPIプリセット削除', '删除自定义 API 预设', 'Supprimer préréglage API'],
  'openrouter.ai/api/v1 또는 IP:포트 (http/https 생략 가능)': [
    'openrouter.ai/api/v1 or IP:Port (http/https optional)',
    'openrouter.ai/api/v1 または IP:ポート',
    'openrouter.ai/api/v1 或 IP:端口（可省略 http/https）',
    'openrouter.ai/api/v1 ou IP:Port',
  ],
  '현재 주소·모델을 내 프리셋 버튼으로 저장 (별칭 입력)': [
    'Save current URL & model as a preset (enter alias)',
    '現在のURL・モデルをプリセット保存（別名を入力）',
    '将当前地址与模型存为预设（输入别名）',
    'Enregistrer URL et modèle en préréglage (alias)',
  ],
  '비워두면 프리셋 내장 프롬프트 블록이나 기본 지침을 사용합니다.': [
    'Leave blank to use preset blocks or built-in instructions.',
    '空欄の場合はプリセット内蔵または標準指示を使用します。',
    '留空时将使用预设内置提示词或默认指令。',
    'Laisser vide pour utiliser les instructions par défaut.',
  ],
  '대화 및 생성 지시 끝에 덧붙일 공통 규칙을 입력하세요.': [
    'Enter shared rules appended after chat and generation instructions.',
    '会話・生成指示の末尾に添える共通ルールを入力してください。',
    '输入附加在对话与生成指令末尾的通用规则。',
    'Règles communes ajoutées après les instructions.',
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
  '온디바이스 엔진 · 메모리': ['On-Device Engines · Memory', 'オンデバイスエンジン・メモリ', '端侧引擎 · 内存', 'Moteurs locaux · Mémoire'],
  '기본 샘플링 파라미터': ['Basic Sampling Parameters', '基本サンプリングパラメータ', '基础采样参数', 'Paramètres d’échantillonnage de base'],
  '고급 샘플링 파라미터 (DRY · XTC · Mirostat · DynaTemp)': [
    'Advanced Sampling (DRY · XTC · Mirostat · DynaTemp)',
    '詳細サンプリング（DRY・XTC・Mirostat・DynaTemp）',
    '高级采样参数（DRY · XTC · Mirostat · DynaTemp）',
    'Échantillonnage avancé (DRY · XTC · Mirostat · DynaTemp)',
  ],
  '백업 · 복원 · 데이터 초기화': ['Backup · Restore · Reset Data', 'バックアップ・復元・データ初期化', '备份 · 恢复 · 数据重置', 'Sauvegarde · Restauration · Réinitialisation'],
  '연결 확인 · 모델 목록 불러오기': ['Test Connection & Fetch Models', '接続確認・モデル一覧を取得', '测试连接并获取模型列表', 'Tester et récupérer les modèles'],
  '모델 목록 조회 중...': ['Fetching models...', 'モデル一覧を取得中...', '正在获取模型列表...', 'Récupération des modèles...'],
  '전체 백업 내보내기 (.json)': ['Export Full Backup (.json)', 'フルバックアップをエクスポート (.json)', '导出完整备份 (.json)', 'Exporter la sauvegarde (.json)'],
  '백업 파일에서 복원': ['Restore from Backup', 'バックアップから復元', '从备份文件恢复', 'Restaurer une sauvegarde'],
  '대화 기록 초기화': ['Clear Chat History', 'チャット履歴を初期化', '清空聊天记录', 'Effacer l’historique'],
  '저장된 API 키 삭제': ['Clear Saved API Keys', '保存済みAPIキーを削除', '清除已保存的 API 密钥', 'Effacer les clés API'],
  '샘플링 기본값 복원': ['Reset Sampling Defaults', 'サンプリング設定を初期化', '重置采样默认值', 'Réinitialiser l’échantillonnage'],
  '무제한 영구 저장소 (IndexedDB · 상한선 없음)': [
    'Unlimited Persistent Storage (IndexedDB · No cap)',
    '無制限永続ストレージ (IndexedDB・上限なし)',
    '无限持久存储（IndexedDB · 无上限）',
    'Stockage persistant illimité (IndexedDB)',
  ],
  '앱 데이터 (영구 보존 · 캐시 삭제 시 절대 유지)': [
    'App Data (Permanent · Preserved on cache clear)',
    'アプリデータ（永続保存・キャッシュ削除でも維持）',
    '应用数据（永久保存 · 清除缓存时保留）',
    'Données appli (Permanentes · Conservées)',
  ],
  '캐시 (임시 파일 · 캐시 삭제 시 정리)': [
    'Cache (Temp files · Cleared on cache clear)',
    'キャッシュ（一時ファイル・削除時に整理）',
    '缓存（临时文件 · 清理缓存时删除）',
    'Cache (Fichiers temp. · Nettoyé)',
  ],
  '측정 중...': ['Measuring...', '計測中...', '计算中...', 'Mesure...'],
  '로컬 llama.cpp': ['Local llama.cpp', 'ローカル llama.cpp', '本地 llama.cpp', 'llama.cpp local'],
  '기타 (직접 입력)': ['Other (Custom)', 'その他（手入力）', '其他（手动输入）', 'Autre (Manuel)'],
  '표준 system 역할로 전송 (권장)': ['Send as standard system role (Recommended)', '標準 system ロールで送信（推奨）', '使用标准 system 角色发送（推荐）', 'Envoyer en rôle system (Recommandé)'],
  'developer 역할로 전송 (OpenAI o-시리즈 호환)': ['Send as developer role (OpenAI o-series)', 'developer ロールで送信（OpenAI o系）', '使用 developer 角色（OpenAI o 系列兼容）', 'Envoyer en rôle developer (OpenAI o)'],
  'OpenAI Images 호환 (/v1/images/generations)': ['OpenAI Images (/v1/images/generations)', 'OpenAI Images互換 (/v1/images/generations)', 'OpenAI Images 兼容 (/v1/images/generations)', 'OpenAI Images (/v1/images/generations)'],
  'Chat 멀티모달 (/v1/chat/completions)': ['Chat Multimodal (/v1/chat/completions)', 'Chatマルチモーダル (/v1/chat/completions)', 'Chat 多模态 (/v1/chat/completions)', 'Chat Multimodal (/v1/chat/completions)'],
  '원격 SD WebUI (/sdapi/v1/txt2img)': ['Remote SD WebUI (/sdapi/v1/txt2img)', 'リモート SD WebUI (/sdapi/v1/txt2img)', '远程 SD WebUI (/sdapi/v1/txt2img)', 'SD WebUI distant (/sdapi/v1/txt2img)'],
  'F16 (무손실 표준 · 기본)': ['F16 (Lossless Standard · Default)', 'F16（無損失標準・既定）', 'F16（无损标准 · 默认）', 'F16 (Standard sans perte)'],
  'Q8_0 (권장 · 메모리 약 47% 절감)': ['Q8_0 (Recommended · ~47% less RAM)', 'Q8_0（推奨・メモリ約47%削減）', 'Q8_0（推荐 · 节省约 47% 内存）', 'Q8_0 (Recommandé · -47% RAM)'],
  'Q5_1 (고품질 압축)': ['Q5_1 (High-Quality Compression)', 'Q5_1（高品質圧縮）', 'Q5_1（高质量压缩）', 'Q5_1 (Haute qualité)'],
  'Q5_0 (중간 압축)': ['Q5_0 (Balanced Compression)', 'Q5_0（標準圧縮）', 'Q5_0（中等压缩）', 'Q5_0 (Compression moyenne)'],
  'Q4_1 (고압축)': ['Q4_1 (High Compression)', 'Q4_1（高圧縮）', 'Q4_1（高压缩）', 'Q4_1 (Haute compression)'],
  'Q4_0 (최대 압축 · 메모리 약 72% 절감)': ['Q4_0 (Max Compression · ~72% less RAM)', 'Q4_0（最大圧縮・メモリ約72%削減）', 'Q4_0（极限压缩 · 节省约 72% 内存）', 'Q4_0 (Comp. max · -72% RAM)'],
  'IQ4_NL (비선형 4비트 · Unsloth 권장)': ['IQ4_NL (Non-linear 4-bit · Unsloth)', 'IQ4_NL（非線形4bit・Unsloth推奨）', 'IQ4_NL（非线性 4bit · Unsloth 推荐）', 'IQ4_NL (4-bit non-linéaire · Unsloth)'],
  'F32 (32비트 원본)': ['F32 (32-bit Full Precision)', 'F32（32ビット原寸）', 'F32（32位原精度）', 'F32 (Précision 32 bits)'],
  '자동 (GGUF 내장 메타데이터 템플릿 사용)': ['Auto (Use GGUF embedded template)', '自動（GGUF内蔵テンプレートを使用）', '自动（使用 GGUF 内置模板）', 'Auto (Modèle GGUF intégré)'],
  '커스텀 Jinja2 템플릿 직접 입력': ['Enter Custom Jinja2 Template', 'カスタムJinja2テンプレートを入力', '手动输入自定义 Jinja2 模板', 'Modèle Jinja2 personnalisé'],
  '채팅 텍스트 색상': ['Chat Text Colors', 'チャットテキスト色', '聊天文字配色', 'Couleurs texte chat'],
  '일반 서술 텍스트': ['Narration / Regular Text', '通常・地の文テキスト', '常规叙述文本', 'Texte narratif'],
  '*별표 입력* (행동 · 지문)': ['*Asterisk* (Actions)', '*アスタリスク*（行動・ト書き）', '*星号*（动作 · 描写）', '*Astérisque* (Actions)'],
  '**굵은 별표** (강조)': ['**Double Asterisk** (Emphasis)', '**太字**（強調）', '**双星号**（强调）', '**Double astérisque** (Emphase)'],
  '업데이트': ['Updates', 'アップデート', '更新', 'Mises à jour'],
  '사용자': ['User', 'ユーザー', '用户', 'Utilisateur'],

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

  // WebUI Browser & Unified Gallery (Images + Video)
  '커스텀 주소': ['Custom URL', 'カスタムURL', '自定义地址', 'URL perso.'],
  '자동저장 ON': ['Auto-save ON', '自動保存 ON', '自动保存开', 'Sauv. auto ON'],
  '자동저장 OFF': ['Auto-save OFF', '自動保存 OFF', '自动保存关', 'Sauv. auto OFF'],
  '한국어 태그': ['Korean Tags', '韓国語タグ', '韩语标签', 'Tags coréens'],
  'PC 화면': ['Desktop View', 'PC表示', '桌面视图', 'Vue Bureau'],
  '모바일': ['Mobile', 'モバイル', '手机视图', 'Mobile'],
  '접속': ['Go', '接続', '访问', 'Aller'],
  '전용 브라우저 열기': ['Open Dedicated AI Browser', '専用AIブラウザを開く', '打开专用 AI 浏览器', 'Ouvrir navigateur AI'],
  '전체 보기': ['View All', 'すべて見る', '查看全部', 'Tout voir'],
  '동기화': ['Sync', '同期', '同步', 'Synchro'],
  '더 불러오기': ['Load More', 'もっと読み込む', '加载更多', 'Charger plus'],
  '가져오기': ['Import', 'インポート', '导入', 'Importer'],
  '복사됨': ['Copied', 'コピー済み', '已复制', 'Copié'],
  '조합 복사': ['Copy Tags', 'タグをコピー', '复制组合', 'Copier tags'],
  '지우기': ['Clear', 'クリア', '清除', 'Effacer'],
  '전체화면': ['Fullscreen', '全画面', '全屏', 'Plein écran'],
  '전체화면 종료': ['Exit Fullscreen', '全画面終了', '退出全屏', 'Quitter plein écran'],
  '100.119.78.6:8188 또는 도메인 (http/https 생략 가능)': [
    '100.119.78.6:8188 or domain (http/https optional)',
    '100.119.78.6:8188 またはドメイン',
    '100.119.78.6:8188 或域名（可省略协议）',
    '100.119.78.6:8188 ou domaine',
  ],
  '한국어로 태그 검색 (예: 긴머리, 파란눈, 교복, 노을, 홍조)...': [
    'Search tags in Korean (e.g. 긴머리, 파란눈, 교복)...',
    '韓国語でタグ検索（例：긴머리, 파란눈, 교복）...',
    '用韩语搜索标签（如 긴머리, 파란눈, 교복）...',
    'Rechercher des tags coréens...',
  ],
  'ComfyUI · Forge 주소를 입력해 접속하세요': [
    'Enter your ComfyUI · Forge URL to connect',
    'ComfyUI・ForgeのURLを入力して接続してください',
    '输入 ComfyUI · Forge 地址以连接',
    'Saisissez une URL ComfyUI · Forge',
  ],
  '모든 미디어': ['All Media', 'すべて', '全部媒体', 'Tous'],
  '이미지': ['Images', '画像', '图像', 'Images'],
  '영상': ['Videos', '動画', '视频', 'Vidéos'],
  '전체 선택': ['Select All', 'すべて選択', '全选', 'Tout sélectionner'],
  '선택 해제': ['Deselect', '選択解除', '取消选择', 'Désélectionner'],
  '일괄 저장': ['Save Selected', '一括保存', '批量保存', 'Enregistrer sélect.'],
  '일괄 삭제': ['Delete Selected', '一括削除', '批量删除', 'Supprimer sélect.'],
  '선택 모드 종료': ['Exit Selection Mode', '選択モード終了', '退出选择模式', 'Quitter sélection'],
  '전체 비우기': ['Clear All', 'すべて空にする', '全部清空', 'Tout vider'],
  '불러오는 중...': ['Loading...', '読み込み中...', '加载中...', 'Chargement...'],
  '프롬프트 · 파일명 검색': ['Search prompt or filename...', 'プロンプト・ファイル名検索...', '搜索提示词或文件名...', 'Rechercher prompt / fichier...'],
  '프롬프트, 모델명, 엔진으로 검색...': ['Search prompt, model, engine...', 'プロンプト・モデル・エンジンで検索...', '搜索提示词、模型或引擎...', 'Rechercher prompt, modèle...'],
  '배경화면으로 설정': ['Set as Wallpaper', '壁紙に設定', '设为应用壁纸', 'Définir en fond d’écran'],
  '캐릭터에 적용': ['Apply to Character', 'キャラクターに適用', '应用到角色', 'Appliquer au personnage'],
  '에셋 이름 (예: smile)': ['Asset name (e.g. smile)', 'アセット名（例：smile）', '素材名称（如 smile）', 'Nom de ressource (ex: smile)'],
  '에셋 추가': ['Add Asset', 'アセット追加', '添加素材', 'Ajouter ressource'],
  '프로필 이미지로 적용': ['Set as Character Avatar', 'プロフィール画像に設定', '设为角色头像', 'Définir comme avatar'],
  '다운로드': ['Download', 'ダウンロード', '下载', 'Télécharger'],
  '저장된 이미지 · 영상이 없습니다': ['No saved images or videos yet', '保存された画像・動画はありません', '暂无保存的图像或视频', 'Aucune image ni vidéo'],
  '저장된 이미지가 없습니다': ['No saved images yet', '保存された画像はありません', '暂无保存的图像', 'Aucune image enregistrée'],
  '검색 결과가 없습니다': ['No matching results', '検索結果がありません', '无匹配结果', 'Aucun résultat'],
  'Lana(이미지 생성) 또는 WebUI 브라우저에서 이미지나 영상을 생성하면 이곳에 모입니다.': [
    'Images and videos from Lana or WebUI Browser appear here automatically.',
    'LanaやWebUIブラウザで生成した画像・動画がここに自動で集まります。',
    '在 Lana 或 WebUI 浏览器生成的图像和视频将自动汇集于此。',
    'Les images et vidéos générées via Lana ou WebUI apparaissent ici.',
  ],
  '이미지 스튜디오 또는 WebUI 브라우저에서 이미지나 영상을 생성하면 이곳에 모입니다.': [
    'Images and videos from Lana or WebUI Browser appear here automatically.',
    'LanaやWebUIブラウザで生成した画像・動画がここに自動で集まります。',
    '在 Lana 或 WebUI 浏览器生成的图像和视频将自动汇集于此。',
    'Les images et vidéos générées via Lana ou WebUI apparaissent ici.',
  ],
  '이미지 스튜디오 열기': ['Open Lana', 'Lanaを開く', '打开 Lana', 'Ouvrir Lana'],
  'WebUI 열기': ['Open WebUI', 'WebUIを開く', '打开 WebUI', 'Ouvrir WebUI'],
  '채팅': ['Chat', 'チャット', '聊天', 'Chat'],
  '가져옴': ['Imported', 'インポート', '已导入', 'Importé'],
  '인코더': ['Encoder', 'エンコーダー', '编码器', 'Encodeur'],
  '전체': ['All', 'すべて', '全部', 'Tout'],

  // Cartridge Vault Modal
  '보유 모듈': ['Installed Modules', '所持モジュール', '已有模块', 'Modules installés'],
  'WebUI 추가': ['Add WebUI', 'WebUI追加', '添加 WebUI', 'Ajouter WebUI'],
  '파일 가져오기': ['Import File', 'ファイル取込', '导入文件', 'Importer fichier'],
  '팩 내보내기 (.kpack.json)': ['Export Pack (.kpack.json)', 'パック出力 (.kpack.json)', '导出扩展包 (.kpack.json)', 'Exporter pack'],
  '팩 삭제': ['Delete Pack', 'パック削除', '删除扩展包', 'Supprimer pack'],
  '팩 분석 중...': ['Analyzing pack...', 'パック解析中...', '正在解析扩展包...', 'Analyse du pack...'],
  '파일 선택 (.zip / .kpack.json)': ['Choose File (.zip / .kpack.json)', 'ファイル選択 (.zip / .kpack.json)', '选择文件 (.zip / .kpack.json)', 'Choisir fichier'],
  '미니앱 이름': ['Mini-app Name', 'ミニアプリ名', '微应用名称', 'Nom de l’app'],
  '한 줄 설명': ['One-line Description', '一行説明', '一句话描述', 'Description courte'],
  '또는': ['or', 'または', '或', 'ou'],
  '웹': ['Web', 'Web', '网页', 'Web'],
  '생성': ['Image', '生成', '生成', 'Création'],
  '공방': ['Workshop', '工房', '工坊', 'Atelier'],
  '도구': ['Tools', 'ツール', '工具', 'Outils'],
  '터미널': ['Terminal', '端末', '终端', 'Terminal'],
  '팩': ['Pack', 'パック', '扩展包', 'Pack'],

  // Chat, Group Chat & Character Workshop / Config
  '새 대화': ['New Chat', '新規チャット', '新建对话', 'Nouveau chat'],
  '새 방': ['New Room', '新規ルーム', '新建群聊', 'Nouveau salon'],
  '메시지 입력...': ['Type a message...', 'メッセージを入力...', '输入消息...', 'Écrire un message...'],
  '전송': ['Send', '送信', '发送', 'Envoyer'],
  '중단': ['Stop', '停止', '停止', 'Arrêter'],
  '재생성': ['Regenerate', '再生成', '重新生成', 'Régénérer'],
  '이어쓰기': ['Continue', '続きを書く', '续写', 'Continuer'],
  '장면 생성': ['Generate Scene', 'シーン生成', '生成场景图', 'Générer scène'],
  '요약': ['Summarize', '要約', '摘要', 'Résumer'],
  '요약 중': ['Summarizing', '要約中', '摘要中', 'Résumé...'],
  '기억 요약': ['Summarize Memory', '記憶を要約', '总结记忆', 'Résumer mémoire'],
  '이미지 다시 생성': ['Regenerate Image', '画像を再生成', '重新生成图像', 'Régénérer image'],
  '장면 이미지': ['Scene Image', 'シーン画像', '场景图', 'Image scène'],
  '추론 중...': ['Thinking...', '推論中...', '思考中...', 'Réflexion...'],
  '응답 입력 중...': ['Generating...', '応答を生成中...', '正在输出...', 'Rédaction...'],
  '응답 준비 중...': ['Preparing...', '応答準備中...', '准备回复中...', 'Préparation...'],
  '다중선택 ON': ['Multi-select ON', '複数選択 ON', '多选开', 'Multi-sél. ON'],
  '다중선택': ['Multi-select', '複数選択', '多选', 'Multi-sél.'],
  '프리셋 사용 안 함': ['Preset Off', 'プリセットなし', '不使用预设', 'Sans préréglage'],
  '비전 이미지 첨부': ['Attach Vision Image', 'ビジョン画像を添付', '附加视觉图像', 'Joindre image vision'],
  '첨부 이미지 제거': ['Remove Image', '添付画像を削除', '移除附件图像', 'Retirer l’image'],
  '비전 첨부 이미지 선택': ['Choose Image for Vision', 'ビジョン用画像を選択', '选择视觉图像', 'Choisir image vision'],
  '페르소나': ['Persona', 'ペルソナ', '人设', 'Persona'],
  '프리셋': ['Preset', 'Preset', '预设', 'Preset'],
  '로어북': ['Lorebook', 'Lorebook', 'Lorebook', 'Lorebook'],
  '작가의 노트': ["Author's Note", '作者ノート', '作者注', "Note de l'auteur"],
  '세계관 · 규칙': ['Worldview · Rules', '世界観・ルール', '世界观 · 规则', 'Monde · Règles'],
  '참여자': ['Members', '参加者', '成员', 'Membres'],
  '그룹 채팅 시작': ['Start Group Chat', 'グループチャット開始', '开始群聊', 'Démarrer Group Chat'],
  '첫 그룹방 만들기': ['Create First Group', '最初のグループを作成', '创建首个群聊', 'Créer un groupe'],
  '공유 세계관 (로어북)': ['Shared Worldview (Lorebook)', '共有世界観 (Lorebook)', '共享世界观 (Lorebook)', 'Monde partagé'],
  '공유 세계관 없음': ['No Shared Worldview', '共有世界観なし', '无共享世界观', 'Aucun monde partagé'],
  '캐릭터 편집': ['Edit Character', 'キャラ編集', '编辑角色', 'Éditer personnage'],
  'AI 전체 생성': ['AI Full Generate', 'AI一括生成', 'AI 全局生成', 'Générer avec IA'],
  'AI 수정': ['AI Edit', 'AI修正', 'AI 修改', 'Modifier avec IA'],
  '새롭게 재생성': ['Regenerate Fresh', '新規再生成', '重新生成', 'Régénérer'],
  '전체내용 생성': ['Generate All', '全項目生成', '生成全部内容', 'Tout générer'],
  '전체내용 수정': ['Edit All', '全項目修正', '修改全部内容', 'Tout modifier'],
  '전체내용 재생성': ['Regenerate All', '全項目再生成', '重制全部内容', 'Tout régénérer'],
  '항목 복제': ['Duplicate Entry', '項目を複製', '复制条目', 'Dupliquer'],
  '항목 삭제': ['Delete Entry', '項目を削除', '删除条目', 'Supprimer'],
  '에셋 삭제': ['Delete Asset', 'アセット削除', '删除素材', 'Supprimer ressource'],
  '한국어': ['Korean', '韓国語', '韩语', 'Coréen'],
  '전체 전송': ['Always Active / Send All', '常時送信', '始终发送', 'Toujours actif'],
  '상시 활성': ['Constant', '常時有効', '常驻激活', 'Constant'],
  '재귀 스캔': ['Recursive', '再帰スキャン', '递归扫描', 'Récursif'],
  '단어 단위 일치': ['Whole Word Match', '単語単位一致', '全词匹配', 'Mot entier'],

  // LTM Constellation View
  '1:1 채팅': ['1:1 Chat', '1対1チャット', '1对1 聊天', 'Chat 1:1'],
  '모든 인물': ['All Characters', 'すべてのキャラ', '所有角色', 'Tous les personnages'],
  '모든 대화방': ['All Rooms', 'すべてのルーム', '所有房间', 'Tous les salons'],
  '확대': ['Zoom In', '拡大', '放大', 'Zoom +'],
  '축소': ['Zoom Out', '縮小', '缩小', 'Zoom -'],
  '화면 초기화': ['Reset View', 'ビューをリセット', '重置视图', 'Réinitialiser vue'],
  '기억 삭제': ['Delete Memory', '記憶を削除', '删除记忆', 'Supprimer souvenir'],
  '상시 기억 고정됨': ['Pinned Memory', '常時固定済み', '已常驻固定', 'Mémoire épinglée'],
  '상시 고정': ['Pin', '固定', '置顶固定', 'Épingler'],
  '원본 대화 발췌 숨기기': ['Hide Original Turns', '元の会話を隠す', '隐藏原对话节选', 'Masquer extrait'],
  '원본 3~5턴 대화 발췌 보기': ['Show Original 3–5 Turns', '元の3~5ターンを表示', '查看原 3~5 轮对话', 'Voir extrait (3–5 tours)'],
  '상호작용 별자리 그래프': ['Interactive Constellation Graph', 'インタラクティブ星座グラフ', '交互式记忆星座图', 'Graphe constellation'],
  '별을 누르면 해당 3~5턴 기억의 상세 내용과 관계가 열립니다 · 드래그 이동 · 두 손가락 핀치 줌': [
    'Tap a star to inspect its 3–5 turn memory · Drag to pan · Pinch to zoom',
    '星をタップで記憶の詳細を表示 · ドラッグで移動 · ピンチで拡大/縮小',
    '点击星点查看 3~5 轮记忆详情 · 拖动平移 · 双指缩放',
    'Touchez une étoile pour voir les détails · Glisser pour déplacer · Pincer pour zoomer',
  ],

  // RPG Maker & Locale Emulator
  '게임 추가': ['Add Game', 'ゲーム追加', '添加游戏', 'Ajouter jeu'],
  '폴더 추가': ['Add Folder', 'フォルダ追加', '添加文件夹', 'Ajouter dossier'],
  '자동 스캔': ['Auto Scan', '自動スキャン', '自动扫描', 'Scan auto'],
  '경로 입력': ['Enter Path', 'パス入力', '输入路径', 'Saisir chemin'],
  'ZIP 가져오기': ['Import ZIP', 'ZIPをインポート', '导入 ZIP', 'Importer ZIP'],
  '폴더 가져오기': ['Import Folder', 'フォルダをインポート', '导入文件夹', 'Importer dossier'],
  '게임 폴더 추가': ['Add Game Folder', 'ゲームフォルダを追加', '添加游戏文件夹', 'Ajouter dossier jeu'],
  'ZIP 게임 가져오기': ['Import ZIP Game', 'ZIPゲームを取込', '导入 ZIP 游戏', 'Importer jeu ZIP'],
  '실행': ['Play', 'プレイ', '运行', 'Jouer'],
  '플레이': ['Play', 'プレイ', '游玩', 'Jouer'],
  '종료': ['Exit', '終了', '退出', 'Quitter'],
  '패드': ['Pad', 'パッド', '手柄', 'Pad'],
  '화면 번역': ['Screen OCR', '画面翻訳', '屏幕翻译', 'OCR Écran'],
  '대사 번역': ['Dialogue Translation', 'セリフ翻訳', '对话翻译', 'Traduction dialogues'],
  '치트': ['Cheats', 'チート', '金手指', 'Cheats'],
  '세이브': ['Saves', 'セーブ', '存档', 'Saves'],
  '가상 패드': ['Gamepad', '仮想パッド', '虚拟手柄', 'Manette'],
  '세이브 백업': ['Backup Saves', 'セーブをバックアップ', '备份存档', 'Sauvegarder'],
  '세이브 복원': ['Restore Saves', 'セーブを復元', '恢复存档', 'Restaurer'],
  '로케일 모듈 열기': ['Open Locale Module', 'ロケール設定を開く', '打开 Locale 模块', 'Ouvrir Locale'],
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
  '목록 번역': ['Translate List', '一覧を翻訳', '翻译列表', 'Traduire liste'],
  '재번역': ['Re-translate', '再翻訳', '重新翻译', 'Retraduire'],
  '번역 목록 삭제': ['Clear Translation Cache', '翻訳キャッシュを削除', '清除翻译缓存', 'Vider cache trad.'],
  '무적 모드': ['God Mode', '無敵モード', '无敌模式', 'Mode invincible'],
  '벽 통과': ['Noclip (Walk Through Walls)', '壁抜け', '穿墙模式', 'Passe-murailles'],
  '적 조우 끄기': ['Disable Encounters', 'エンカウント無効', '关闭遇敌', 'Sans combats'],
  '플레이어 이동 속도': ['Move Speed', '移動速度', '移动速度', 'Vitesse'],
  '파티 전원 완전 회복': ['Full Recover Party', 'パーティ全回復', '全队完全恢复', 'Soin complet équipe'],
  '강제 세이브 화면 열기': ['Open Force Save', '強制セーブを開く', '打开强制存档', 'Sauvegarde forcée'],
  '파티 소지금 (골드)': ['Party Gold', '所持金 (Gold)', '队伍金币', 'Or de l’équipe'],
  '플레이어 강제 맵 이동': ['Teleport to Map', 'マップ強制移動', '强制传送地图', 'Téléportation carte'],
  '소비 아이템': ['Items', '消費アイテム', '消耗道具', 'Objets'],
  '무기': ['Weapons', '武器', '武器', 'Armes'],
  '방어구': ['Armors', '防具', '防具', 'Armures'],
  '기본 · 전투': ['Basic · Battle', '基本・戦闘', '基础 · 战斗', 'Base · Combat'],
  '골드 · 파티': ['Gold · Party', 'ゴールド・パーティ', '金币 · 队伍', 'Or · Équipe'],
  '아이템': ['Items', 'アイテム', '道具', 'Objets'],
  '스위치 · 변수': ['Switches · Variables', 'スイッチ・変数', '开关 · 变量', 'Interrupteurs · Vars'],
  '맵 이동': ['Map Transfer', 'マップ移動', '地图传送', 'Téléport'],
  '플레이어 열기': ['Open Game Player', 'プレイヤーを開く', '打开播放器', 'Ouvrir lecteur'],
  '새 프로필': ['New Profile', '新規プロフィール', '新建配置文件', 'Nouveau profil'],
  '깨진 파일명 복구': ['Repair Garbled Filenames', '文字化けファイル名修復', '修复乱码文件名', 'Réparer noms corrompus'],
  '폴더 선택 후 미리보기 검사': ['Pick Folder & Preview Scan', 'フォルダ選択・プレビュー検査', '选择文件夹预览扫描', 'Choisir dossier'],
  '언어 환경 위장 (navigator / Intl)': ['Spoof Browser Locale (navigator / Intl)', '言語環境偽装 (navigator / Intl)', '伪装语言环境 (navigator / Intl)', 'Simuler locale (Intl)'],
  '시간대(TZ) 위장': ['Spoof Timezone (TZ)', 'タイムゾーン偽装', '伪装时区 (TZ)', 'Simuler fuseau horaire'],
  '비-UTF8 게임 텍스트 자동 변환': ['Auto-convert Non-UTF8 Text', '非UTF-8テキスト自動変換', '自动转码非 UTF-8 文本', 'Convertir texte non-UTF8'],
  '전역 기본 프로필 사용': ['Use Global Default Profile', '全体既定プロフィールを使用', '使用全局默认配置', 'Utiliser profil par défaut'],
  '이 게임에서는 끄기': ['Disable for This Game', 'このゲームでは無効', '此游戏禁用', 'Désactiver pour ce jeu'],
  '에뮬레이터 활성': ['Emulator Active', 'エミュレータ有効', '模拟器已激活', 'Émulateur actif'],
  '에뮬레이터 꺼짐': ['Emulator Off', 'エミュレータ停止', '模拟器已关闭', 'Émulateur désactivé'],
  '선택됨': ['Selected', '選択中', '已选择', 'Sélectionné'],
  '기본으로 사용': ['Set Default', '既定に設定', '设为默认', 'Définir par défaut'],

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
  '장기기억(LTM)': ['Long-Term Memory (LTM)', '長期記憶 (LTM)', '长期记忆 (LTM)', 'Mémoire (LTM)'],

  // App Settings, Chat Styling, Inference, Sampling, Diagnostics & Backup (Exhaustive)
  'ChatML (Qwen / Yi / Hermes 표준)': ['ChatML (Qwen / Yi / Hermes Standard)', 'ChatML（Qwen / Yi / Hermes標準）', 'ChatML（Qwen / Yi / Hermes 标准）', 'ChatML (Standard Qwen / Yi / Hermes)'],
  '버전 정보 확인 대기': ['Waiting to check versions', 'バージョン確認待ち', '等待检查版本信息', 'En attente de vérification'],
  'RisuP 프리셋 파일을 읽지 못했습니다.': ['Failed to read the RisuP preset file.', 'RisuPプリセットを読み込めませんでした。', '无法读取 RisuP 预设文件。', 'Impossible de lire le préréglage RisuP.'],
  '백업 파일을 읽지 못했습니다.': ['Failed to read backup file.', 'バックアップファイルを読み込めませんでした。', '无法读取备份文件。', 'Impossible de lire le fichier de sauvegarde.'],
  '구성요소 최신 버전 확인 중...': ['Checking latest component versions...', 'コンポーネントの最新バージョンを確認中...', '正在检查组件最新版本...', 'Vérification des dernières versions...'],
  '구성요소 자동 업데이트 확인 중 오류가 발생했습니다.': ['Error checking component updates.', 'アップデート確認中にエラーが発生しました。', '检查组件自动更新时出错。', 'Erreur lors de la vérification des mises à jour.'],
  '알 수 없는 앱 설치 권한을 허용한 뒤 다시 눌러 주세요.': ['Allow "Install unknown apps" permission and try again.', '提供元不明のアプリのインストールを許可して再試行してください。', '请允许安装未知应用权限后重试。', 'Autorisez les applis inconnues puis réessayez.'],
  '통합 APK 다운로드/설치 실행에 실패했습니다.': ['Failed to download or launch the unified APK installer.', '統合APKのダウンロード/インストールに失敗しました。', '统合 APK 下载/安装启动失败。', 'Échec du téléchargement/installation de l’APK.'],
  '내장 버전 복원에 실패했습니다.': ['Failed to restore built-in version.', '内蔵バージョンの復元に失敗しました。', '恢复内置版本失败。', 'Échec de la restauration de la version intégrée.'],
  '웹 UI · 게임 플레이어 · RisuAI · 태그 사전을 OTA로 즉시 업데이트합니다.': ['Instantly updates Web UI, Game Player, RisuAI, and Tag Dictionary via OTA.', 'Web UI・ゲームプレイヤー・RisuAI・タグ辞書をOTAで即時更新します。', '通过 OTA 即时更新 Web UI、游戏播放器、RisuAI 与标签词典。', 'Met à jour instantanément l’interface Web, le lecteur de jeux, RisuAI et les tags via OTA.'],
  '최신 버전 확인 · 적용 중...': ['Checking & applying latest version...', '最新バージョン確認・適用中...', '正在检查并应用最新版本...', 'Vérification et application...'],
  'APK 다운로드 중...': ['Downloading APK...', 'APKダウンロード中...', '正在下载 APK...', 'Téléchargement de l’APK...'],
  '다운로드 중...': ['Downloading...', 'ダウンロード中...', '下载中...', 'Téléchargement...'],
  '업데이트 완료': ['Updated', '更新完了', '已更新', 'À jour'],
  '최신': ['Latest', '最新', '最新', 'À jour'],
  '신규 APK 준비됨': ['New APK Ready', '新APK準備完了', '新 APK 已就绪', 'Nouvel APK prêt'],
  '외부 업스트림 참고': ['External Upstream Ref', '外部アップストリーム参照', '外部上游参考', 'Référence externe'],
  '확인 대기': ['Pending Check', '確認待ち', '等待检查', 'En attente'],
  '복원 중...': ['Restoring...', '復元中...', '恢复中...', 'Restauration...'],
  '통합 구성요소 매니페스트 JSON URL': ['Unified Components Manifest JSON URL', '統合コンポーネントマニフェストJSON URL', '统一组件清单 JSON URL', 'URL JSON du manifeste des composants'],
  '사용자 지정 배경 적용 중': ['Custom wallpaper applied', 'カスタム壁紙適用中', '已应用自定义壁纸', 'Fond d’écran personnalisé actif'],
  '기본 배경': ['Default wallpaper', '既定の背景', '默认背景', 'Fond par défaut'],
  '기기 갤러리': ['Device Gallery', '端末ギャラリー', '设备相册', 'Galerie appareil'],
  '초기화': ['Reset', 'リセット', '重置', 'Réinitialiser'],
  '끄면 Enter는 줄바꿈, 전송 버튼 사용': ['When off, Enter inserts a newline; use Send button.', 'オフ時はEnterで改行し、送信ボタンを使用します。', '关闭后按 Enter 换行，点击发送按钮发送。', 'Désactivé : Entrée insère un saut de ligne.'],
  '실시간 답변 출력에 맞춰 화면 따라가기': ['Keep view pinned to latest streamed response.', 'リアルタイムの応答生成に合わせて画面を追従します。', '随实时回复输出自动滚动画面。', 'Suit l’affichage en temps réel pendant la génération.'],
  '응답 시작 시 추론 내용을 바로 펼쳐 표시': ['Automatically expand <think> blocks when generation starts.', '応答開始時に推論内容を展開表示します。', '回复开始时自动展开推理内容。', 'Déplie automatiquement les blocs de réflexion.'],
  '각 대사 상단에 생성 시각 표시': ['Display generation timestamp above each message.', '各メッセージ上部に生成時刻を表示します。', '在每条消息上方显示生成时间。', 'Affiche l’heure au-dessus de chaque message.'],
  '캐릭터 답변 옆에 사용된 모델명 표시': ['Show the model used beside character replies.', 'キャラクター応答の横に使用モデル名を表示します。', '在角色回复旁显示使用的模型名称。', 'Affiche le modèle utilisé à côté de la réponse.'],
  '실수로 대화를 지우지 않도록 확인 창 표시': ['Ask confirmation before deleting messages.', '誤削除を防ぐため確認ダイアログを表示します。', '防止误删对话时弹出确认提示。', 'Demande confirmation avant de supprimer un message.'],
  '일반 · *별표* · "큰 따옴표" · \'작은 따옴표\' 색상 구분 활성': ['Normal · *Action* · "Dialogue" · \'Thought\' colors active', '通常・*動作*・"セリフ"・\'心の声\' 色分け有効', '常规 · *动作* · "对话" · \'内心\' 分色已启用', 'Couleurs Normal · *Action* · "Dialogue" · \'Pensée\' actives'],
  '색상 구분 비활성': ['Color differentiation disabled', '文字色分け無効', '文字分色已禁用', 'Différenciation des couleurs désactivée'],
  '출력 색상 구분': ['Differentiate Output Colors', '出力文字を色分け', '启用输出分色', 'Différencier les couleurs de sortie'],
  '내 입력에도 적용': ['Apply to My Messages Too', '自分の入力にも適用', '也应用于我的输入', 'Appliquer aussi à mes messages'],
  '*별표* 기울임': ['Italicize *Asterisk* Text', '*アスタリスク*を斜体表示', '*星号* 文本斜体显示', 'Mettre *astérisques* en italique'],
  'RisuAI 스타일 프리셋': ['RisuAI Style Presets', 'RisuAI スタイルプリセット', 'RisuAI 风格预设', 'Préréglages de style RisuAI'],
  '기본값 복원': ['Restore Defaults', '既定に戻す', '恢复默认', 'Rétablir défauts'],
  'RisuAI 클래식': ['RisuAI Classic', 'RisuAI クラシック', 'RisuAI 经典', 'RisuAI Classique'],
  'RisuAI 모노 소프트': ['RisuAI Mono Soft', 'RisuAI モノソフト', 'RisuAI 柔光单色', 'RisuAI Mono Doux'],
  '웜 노블 (야간 독서)': ['Warm Novel (Night Reading)', 'ウォームノベル（夜間読書）', '暖色小说（夜间阅读）', 'Roman Chaud (Lecture nuit)'],
  '라이트 노블 (밝은 테마)': ['Light Novel (Bright Theme)', 'ライトノベル（明テーマ）', '浅色小说（明亮主题）', 'Roman Clair (Thème clair)'],
  '대사 하늘빛 · 속마음 앰버 · *지문* 슬레이트': ['Dialogue Sky · Thought Amber · *Narration* Slate', 'セリフ水色・心の声アンバー・*描写*スレート', '对话天蓝 · 内心琥珀 · *动作* 岩灰', 'Dialogue Ciel · Pensée Ambre · *Action* Ardoise'],
  '대사 순백 · 속마음 라벤더 · *지문* 은회색': ['Dialogue White · Thought Lavender · *Narration* Silver', 'セリフ純白・心の声ラベンダー・*描写*銀灰', '对话纯白 · 内心薰衣草 · *动作* 银灰', 'Dialogue Blanc · Pensée Lavande · *Action* Argent'],
  '대사 로즈코랄 · 속마음 골드 · *지문* 웜그레이': ['Dialogue Rose · Thought Gold · *Narration* Warm Gray', 'セリフローズ・心の声ゴールド・*描写*ウォームグレー', '对话玫瑰 · 内心金色 · *动作* 暖灰', 'Dialogue Rose · Pensée Or · *Action* Gris chaud'],
  '대사 딥블루 · 속마음 앰버브라운 · *지문* 슬레이트': ['Dialogue Deep Blue · Thought Amber Brown · *Narration* Slate', 'セリフディープブルー・心の声ブラウン・*描写*スレート', '对话深蓝 · 内心棕褐 · *动作* 岩灰', 'Dialogue Bleu profond · Pensée Brun · *Action* Ardoise'],
  '비우면 테마 기본색': ['Leave empty for theme default', '空欄でテーマ既定色', '留空则使用主题默认色', 'Vide = couleur du thème'],
  '예: *고개를 끄덕인다*': ['e.g. *nods softly*', '例: *静かに頷く*', '例：*轻轻点头*', 'Ex. : *hoche la tête*'],
  '"큰 따옴표" (대사 · 「」)': ['"Double Quotes" (Dialogue · 「」)', '"二重引用符"（セリフ・「」）', '"双引号"（对话 · 「」）', '"Guillemets" (Dialogue · 「」)'],
  '예: "여기서 기다리고 있었어."': ['e.g. "I was waiting right here."', '例: "ここで待っていたよ。"', '例："我一直在这里等你。"', 'Ex. : "Je t’attendais ici."'],
  "'작은 따옴표' (속마음 · 『』)": ["'Single Quotes' (Inner Thought · 『』)", "'一重引用符'（心の声・『』）", "'单引号'（内心独白 · 『』）", "'Apostrophes' (Pensées · 『』)"],
  "예: '조금 긴장되는데...'": ["e.g. 'I'm a bit nervous...'", "例: '少し緊張するな...'", "例：'有点紧张啊...'", "Ex. : 'Je suis un peu nerveux...'"],
  '실시간 채팅 출력 미리보기 (1:1 · 그룹 채팅 공통 적용)': ['Live Chat Output Preview (Applies to 1:1 & Group Chat)', 'リアルタイム表示プレビュー（1対1・グループ共通）', '实时聊天输出预览（适用于 1对1 与群聊）', 'Aperçu en direct (1:1 & Groupe)'],
  '창밖으로 빗방울이 잔잔하게 떨어졌다. *그녀는 천천히 고개를 들어 미소 지었다.* "오래 기다렸지? 이제 바로 시작하자." \'오늘 대화는 꼭 기억해 두어야겠어.\' **중요한 약속**이었다.': [
    'Raindrops fell gently outside the window. *She slowly lifted her gaze and smiled.* "Did I keep you waiting? Let\'s begin right away." \'I must remember today\'s conversation.\' It was an **important promise**.',
    '窓の外では雨粒が静かに落ちていた。*彼女はゆっくり顔を上げて微笑んだ。* "待たせたね？さあ始めよう。" \'今日の会話は覚えておこう。\' **大切な約束**だった。',
    '窗外雨点轻轻落下。*她缓缓抬起头微笑。* "久等了吧？我们现在就开始吧。" \'今天的对话一定要牢牢记住。\' 这是一个**重要的约定**。',
    'La pluie tombait doucement dehors. *Elle leva lentement les yeux et sourit.* "Tu as attendu longtemps ? Commençons tout de suite." \'Je dois retenir cette conversation.\' C’était une **promesse importante**.',
  ],
  '*우산을 접어두며* "괜찮아, 나도 방금 도착했어." \'생각보다 일찍 만났네.\'': [
    '*Folding the umbrella* "It\'s fine, I just got here too." \'We met earlier than expected.\'',
    '*傘を閉じながら* "大丈夫、私も今着いたところ。" \'思ったより早く会えたな。\'',
    '*收起雨伞* "没关系，我也刚到。" \'比想象中更早见面呢。\'',
    '*Repliant son parapluie* "Pas de souci, je viens aussi d’arriver." \'On s’est retrouvés plus tôt que prévu.\'',
  ],
  '모델 미선택': ['No model selected', 'モデル未選択', '未选择模型', 'Aucun modèle sélectionné'],
  '엔드포인트 미설정': ['Endpoint not configured', 'エンドポイント未設定', '未设置端点', 'Point d’accès non défini'],
  'API 엔드포인트 URL (모든 OpenAI 호환 / 리버스 프록시 / 자체 서버 주소 입력 가능)': ['API Endpoint URL (Any OpenAI-compatible, Reverse Proxy, or Custom Server)', 'API エンドポイント URL（OpenAI互換・リバースプロキシ対応）', 'API 端点 URL（兼容所有 OpenAI 接口 / 反向代理 / 自建服务）', 'URL du point d’accès API (Compatible OpenAI / Proxy / Serveur local)'],
  '추가 헤더 닫기': ['Hide Custom Headers', '追加ヘッダーを閉じる', '收起附加请求头', 'Masquer en-têtes'],
  '커스텀 헤더 / 프리셋 저장': ['Custom Headers / Save Preset', 'カスタムヘッダー / 保存', '自定义请求头 / 保存预设', 'En-têtes / Sauver préréglage'],
  '추가 커스텀 HTTP 헤더 JSON (선택 · 특수 게이트웨이/프록시용)': ['Additional Custom HTTP Headers JSON (Optional · Proxy/Gateway)', '追加HTTPヘッダー JSON（任意）', '附加自定义 HTTP 请求头 JSON（可选）', 'En-têtes HTTP personnalisés JSON (Optionnel)'],
  '프리셋 저장': ['Save Preset', 'プリセット保存', '保存预设', 'Enregistrer préréglage'],
  'API 키 (OpenRouter / Bearer 토큰)': ['API Key (OpenRouter / Bearer Token)', 'API キー（OpenRouter / Bearer）', 'API 密钥（OpenRouter / Bearer 令牌）', 'Clé API (OpenRouter / Jeton Bearer)'],
  '기기에 안전하게 저장': ['Stored securely on device', '端末内に安全に保存', '安全保存在本机设备中', 'Stockée localement en sécurité'],
  '토큰 숨기기': ['Hide Token', 'トークンを隠す', '隐藏密钥', 'Masquer jeton'],
  '토큰 보기': ['Show Token', 'トークンを表示', '显示密钥', 'Afficher jeton'],
  '먼저 위에서 [연결 확인 · 모델 목록 불러오기]를 눌러주세요': ['Click [Test Connection & Fetch Models] above first', '先に上の [接続確認・モデル一覧取得] を押してください', '请先点击上方的 [测试连接并拉取模型列表]', 'Cliquez d’abord sur [Tester & Récupérer modèles]'],
  '또는 모델 ID 직접 입력 (예: google/gemini-3.1-pro-preview, anthropic/claude-sonnet-4.5, deepseek/deepseek-v3.2)': ['Or enter model ID manually (e.g. google/gemini-3.1-pro-preview, deepseek/deepseek-v3.2)', 'またはモデルIDを直接入力（例: google/gemini-3.1-pro-preview）', '或直接输入模型 ID（如 google/gemini-3.1-pro-preview）', 'Ou saisir l’ID du modèle manuellement'],
  'Lite Chat · 그룹 채팅 · 캐릭터 공방에 공통 적용되는 ': ['Global preset shared by Lite Chat, Group Chat, and Workshop (', 'Lite Chat・グループ・キャラ工房に共通適用される ', '适用于 Lite Chat、群聊与角色工坊的通用 ', 'Préréglage partagé pour Lite Chat, Groupe et Atelier ('],
  " 프리셋입니다. 로컬 모델 컨텍스트가 부족할 때는 '사용 안 함'으로 끌 수 있습니다.": ['). Disable with "None" to save local model context.', ' プリセットです。ローカルモデルのコンテキスト節約時は無効にできます。', ' 预设。本地模型上下文不足时可选择关闭。', '). Désactivez pour économiser le contexte local.'],
  '.risup 가져오기': ['Import .risup', '.risup 取込', '导入 .risup', 'Importer .risup'],
  '새 프리셋': ['New Preset', '新規プリセット', '新建预设', 'Nouveau préréglage'],
  '프리셋 끄기': ['Disable Preset', 'プリセットOFF', '关闭预设', 'Désactiver'],
  '현재 프리셋이 비활성화되어 Lite Chat · 그룹 채팅 · 캐릭터 공방에 프리셋 프롬프트 및 샘플링 덮어쓰기가 주입되지 않습니다.': ['Preset is disabled. Prompt blocks and sampling overrides are not injected into Lite Chat, Group Chat, or Workshop.', 'プリセットは無効です。チャットや工房にプロンプトやサンプリング設定は注入されません。', '当前预设已禁用，不会向 Lite Chat、群聊或工坊注入提示词与采样覆盖。', 'Préréglage désactivé : aucune instruction ni échantillonnage injecté.'],
  '프리셋 이름': ['Preset Name', 'プリセット名', '预设名称', 'Nom du préréglage'],
  '샘플링 전역 반영': ['Apply Sampling Globally', 'サンプリングを全体反映', '同步采样至全局', 'Appliquer échantillonnage globalement'],
  '시스템 템플릿 (System Prompt)': ['System Prompt Template', 'システムプロンプト', '系统模板 (System Prompt)', 'Modèle Système (System Prompt)'],
  '글로벌 노트 · 포스트 히스토리 (Post-History)': ['Global Note · Post-History', 'グローバルノート・Post-History', '全局注释 · 后置历史 (Post-History)', 'Note globale · Post-historique'],
  '프리셋 토글 옵션': ['Preset Toggle Options', 'プリセットトグル設定', '预设开关选项', 'Options des bascules'],
  '커스텀 API': ['Custom API', 'カスタム API', '自定义 API', 'API personnalisée'],
  'NovelAI V5 / V4.5 Persistent API 토큰': ['NovelAI V5 / V4.5 Persistent API Token', 'NovelAI V5 / V4.5 Persistent トークン', 'NovelAI V5 / V4.5 持久 API 令牌', 'Jeton API persistant NovelAI V5 / V4.5'],
  'WebUI Forge / A1111 주소 · 인증 토큰 (선택)': ['WebUI Forge / A1111 URL & Auth Key (Optional)', 'WebUI Forge / A1111 URL・認証キー（任意）', 'WebUI Forge / A1111 地址与密钥（可选）', 'URL WebUI Forge / A1111 & Clé (Optionnel)'],
  '192.168.0.10:7860 (프로토콜 생략 가능)': ['192.168.0.10:7860 (protocol optional)', '192.168.0.10:7860（プロトコル省略可）', '192.168.0.10:7860（可省略协议）', '192.168.0.10:7860 (sans protocole ok)'],
  'Forge 인증 키 (선택)': ['Forge Auth Key (Optional)', 'Forge 認証キー（任意）', 'Forge 认证密钥（可选）', 'Clé d’auth Forge (Optionnel)'],
  'ComfyUI 주소 · 인증 토큰 (선택)': ['ComfyUI URL & Auth Key (Optional)', 'ComfyUI URL・認証キー（任意）', 'ComfyUI 地址与密钥（可选）', 'URL ComfyUI & Clé (Optionnel)'],
  '100.119.78.6:8188 (프로토콜 생략 가능)': ['100.119.78.6:8188 (protocol optional)', '100.119.78.6:8188（プロトコル省略可）', '100.119.78.6:8188（可省略协议）', '100.119.78.6:8188 (sans protocole ok)'],
  'ComfyUI 인증 키 (선택)': ['ComfyUI Auth Key (Optional)', 'ComfyUI 認証キー（任意）', 'ComfyUI 认证密钥（可选）', 'Clé d’auth ComfyUI (Optionnel)'],
  '기타 커스텀 이미지 API (OpenAI · Together · Gemini REST · 사설 서버)': ['Other Custom Image API (OpenAI · Together · Gemini · Self-hosted)', 'その他カスタム画像 API（OpenAI・Gemini等）', '其他自定义图像 API（OpenAI · Together · Gemini 等）', 'Autre API Image (OpenAI · Together · Gemini · Privé)'],
  'api.openai.com/v1/images/generations (프로토콜 생략 가능)': ['api.openai.com/v1/images/generations (protocol optional)', 'api.openai.com/v1/images/generations（プロトコル省略可）', 'api.openai.com/v1/images/generations（可省略协议）', 'api.openai.com/v1/images/generations'],
  '커스텀 이미지 API 키 (Bearer / Gemini 키)': ['Custom Image API Key (Bearer / Gemini Key)', 'カスタム画像 API キー', '自定义图像 API 密钥', 'Clé API Image personnalisée'],
  '기본 모델 ID (예: gpt-image-2.6-sunburst)': ['Default Model ID (e.g. gpt-image-2.6-sunburst)', '既定モデル ID（例: gpt-image-2.6-sunburst）', '默认模型 ID（如 gpt-image-2.6-sunburst）', 'ID modèle par défaut'],
  'Hugging Face 토큰 (비공개/게이트 LLM 다운로드용 · 선택)': ['Hugging Face Token (Gated/Private LLMs · Optional)', 'Hugging Face トークン（限定モデル用・任意）', 'Hugging Face 令牌（受限/私有模型 · 可选）', 'Jeton Hugging Face (Modèles privés · Optionnel)'],
  '이미지 API 연결 확인 중...': ['Checking image backend connection...', '画像APIの接続を確認中...', '正在检查图像 API 连接...', 'Vérification connexion image...'],
  'Hexagon NPU · Vulkan GPU 자동 가속 (GPU 레이어 -1 = 자동)': ['Hexagon NPU · Vulkan GPU auto acceleration (GPU layers -1 = Auto)', 'Hexagon NPU・Vulkan GPU 自動加速（GPU層 -1 = 自動）', 'Hexagon NPU · Vulkan GPU 自动加速（GPU 层 -1 = 自动）', 'Accélération auto Hexagon NPU · Vulkan GPU (couches -1 = Auto)'],
  'LiteRT-LM (.litertlm / .task) 가속기 백엔드': ['LiteRT-LM (.litertlm / .task) Accelerator Backend', 'LiteRT-LM (.litertlm / .task) アクセラレータ', 'LiteRT-LM (.litertlm / .task) 加速后端', 'Accélérateur LiteRT-LM (.litertlm / .task)'],
  'GPU 우선 (자동 CPU 폴백)': ['GPU First (Auto CPU Fallback)', 'GPU 優先（自動 CPU フォールバック）', 'GPU 优先（自动回退 CPU）', 'GPU prioritaire (repli CPU auto)'],
  'CPU 전용 (호환성 우선)': ['CPU Only (Compatibility First)', 'CPU のみ（互換性優先）', '仅 CPU（兼容性优先）', 'CPU uniquement (compatibilité)'],
  '컨텍스트 크기 직접 입력': ['Enter context size', 'コンテキストサイズ直接入力', '手动输入上下文大小', 'Saisir la taille du contexte'],
  '컨텍스트 초과 방지 · 응답 공간 확보': ['Context Overflow Guard & Reply Reserve', 'コンテキスト超過防止・応答枠確保', '防上下文溢出 · 预留回复空间', 'Protection contexte & réserve de réponse'],
  '최근 전송 대화 수 (이전 대화는 LTM으로 기억)': ['Recent Messages Sent (Older saved in LTM)', '直近送信メッセージ数（以前はLTM記憶）', '最近发送对话数（更早由 LTM 记忆）', 'Messages récents envoyés (anciens en LTM)'],
  '10 (5왕복)': ['10 (5 turns)', '10 (5往復)', '10 (5 轮)', '10 (5 tours)'],
  '16 (8왕복)': ['16 (8 turns)', '16 (8往復)', '16 (8 轮)', '16 (8 tours)'],
  '20 (10왕복·기본)': ['20 (10 turns·Default)', '20 (10往復・既定)', '20 (10 轮·默认)', '20 (10 tours·Défaut)'],
  '30 (15왕복)': ['30 (15 turns)', '30 (15往復)', '30 (15 轮)', '30 (15 tours)'],
  '전체(-1)': ['All (-1)', 'すべて (-1)', '全部 (-1)', 'Tout (-1)'],
  '최근 전송 대화 수': ['Recent messages to send', '直近送信メッセージ数', '最近发送对话数', 'Messages récents à envoyer'],
  '최근 N개 대화만 직접 전송하고, 그 이전 대화는 장기기억(LTM) 요약으로 읽어 컨텍스트와 속도를 최적화합니다.': ['Sends only the latest N messages directly and injects earlier history via LTM summaries for speed and context.', '直近N件のみを直接送信し、それ以前は長期記憶(LTM)要約で読み込んで高速化します。', '仅直接发送最近 N 条消息，更早对话通过长期记忆 (LTM) 摘要读取，兼顾速度与上下文。', 'N’envoie directement que les N derniers messages et résume l’historique antérieur via LTM.'],
  '응답 예약 토큰 (출력 잘림 방지)': ['Reserved Reply Tokens (Prevent Cutoff)', '応答予約トークン（途切れ防止）', '回复预留 Token（防止截断）', 'Jetons réservés à la réponse'],
  '응답 예약 토큰': ['Reserved reply tokens', '応答予約トークン', '回复预留 Token', 'Jetons de réponse réservés'],
  '컨텍스트 초과 시 처리 방식': ['When Context Exceeds Limit', 'コンテキスト超過時の処理', '上下文超限时处理方式', 'En cas de dépassement'],
  '오래된 대화 정리 (권장)': ['Trim Oldest Turns (Recommended)', '古い会話を整理（推奨）', '精简旧对话（推荐）', 'Élaguer anciens échanges (Rec.)'],
  '시스템까지 압축': ['Compact System Prompt Too', 'システムまで圧縮', '连同系统提示压缩', 'Compacter jusqu’au système'],
  '자동 정리 끄기': ['Disable Auto-Trim', '自動整理オフ', '关闭自动精简', 'Désactiver l’élagage auto'],
  '오프닝(첫 대사) 항상 유지': ['Always Keep First Greeting', '最初のセリフを常に保持', '始终保留开场白（首句）', 'Toujours garder le message d’accueil'],
  '기본 꺼짐 · 캐릭터 설명·성격·시나리오는 시스템 프롬프트에 항상 유지되며, 첫인사는 오래된 대화와 함께 자연스럽게 제외됩니다': ['Default OFF · Character sheet & scenario stay pinned in system prompt while opening greeting ages out naturally.', '既定オフ · キャラ設定やシナリオは常に保持され、最初の挨拶は古い会話と共に自然に除外されます。', '默认关闭 · 角色设定与场景始终保留在系统提示中，开场白会随旧对话自然移出。', 'Désactivé par défaut · Fiche et scénario restent épinglés ; l’accueil expire naturellement.'],
  'V 캐시 양자화 사용 시 Auto 또는 ON 필수': ['Requires Auto or ON when using V-cache quantization', 'Vキャッシュ量子化時は Auto または ON 必須', '使用 V 缓存量化时需设为 Auto 或 ON', 'Auto ou ON requis pour la quant. V'],
  'Auto (자동)': ['Auto', 'Auto (自動)', 'Auto (自动)', 'Auto'],
  'ON (강제 활성)': ['ON (Force)', 'ON (強制有効)', 'ON (强制启用)', 'ON (Forcé)'],
  'OFF (비활성)': ['OFF (Disabled)', 'OFF (無効)', 'OFF (禁用)', 'OFF (Désactivé)'],
  'RoPE Freq Scale (0=자동)': ['RoPE Freq Scale (0=Auto)', 'RoPE Freq Scale (0=自動)', 'RoPE 频率缩放 (0=自动)', 'RoPE Freq Scale (0=Auto)'],
  'RoPE Freq Base (0 = 모델 기본값 유지)': ['RoPE Freq Base (0 = Keep Model Default)', 'RoPE Freq Base (0 = モデル既定値維持)', 'RoPE 频率基数 (0 = 保持模型默认)', 'RoPE Freq Base (0 = défaut modèle)'],
  '빠른 로드 · OS 페이지 캐시 공유': ['Fast load · Shares OS page cache', '高速ロード・OSページキャッシュ共有', '快速加载 · 共享系统页缓存', 'Chargement rapide · Cache OS partagé'],
  '스와핑 방지 (여유 RAM 충분할 때만)': ['Prevent swapping (only with ample free RAM)', 'スワップ防止（十分な空きRAMがある場合）', '防止换页（仅在可用内存充足时启用）', 'Évite le swap (si RAM libre suffisante)'],
  '컨텍스트 초과 시 앞부분 자동 이동': ['Automatically shift early tokens when context fills', 'コンテキスト超過時に先頭部分を自動シフト', '上下文满时自动前移早期内容', 'Décale le début quand le contexte est plein'],
  '매 턴 캐릭터 시트 재연산 생략': ['Skip recomputing static character sheet every turn', '毎ターンのキャラ設定再計算を省略', '跳过每轮重复计算角色卡静态内容', 'Évite de recalculer la fiche à chaque tour'],
  '로컬 엔진 재시작 중...': ['Restarting local engine...', 'ローカルエンジン再起動中...', '正在重启本地引擎...', 'Redémarrage du moteur local...'],
  '챗 템플릿 · 추론': ['Chat Template · Reasoning', 'チャットテンプレート・推論', '对话模板 · 推理', 'Modèle de chat · Raisonnement'],
  'Jinja2 챗 템플릿 엔진 활성화 (--jinja)': ['Enable Jinja2 Template Engine (--jinja)', 'Jinja2 テンプレートエンジン有効化 (--jinja)', '启用 Jinja2 对话模板引擎 (--jinja)', 'Activer moteur Jinja2 (--jinja)'],
  'Qwen3, Gemma 3/4, Llama 3.3, DeepSeek 등 최신 GGUF 포맷 정확도 향상': ['Improves formatting accuracy for Qwen3, Gemma 3/4, Llama 3.3, DeepSeek, etc.', 'Qwen3 / Gemma 3/4 / Llama 3.3 / DeepSeek 等の最新GGUF精度を向上', '提升 Qwen3、Gemma 3/4、Llama 3.3、DeepSeek 等新 GGUF 模型格式精度', 'Améliore la précision pour Qwen3, Gemma 3/4, Llama 3.3, DeepSeek'],
  'llama.cpp 챗 템플릿 (--chat-template)': ['llama.cpp Chat Template (--chat-template)', 'llama.cpp チャットテンプレート (--chat-template)', 'llama.cpp 对话模板 (--chat-template)', 'Modèle llama.cpp (--chat-template)'],
  '커스텀 Jinja2 챗 템플릿 (--chat-template-file로 전달)': ['Custom Jinja2 Template (passed via --chat-template-file)', 'カスタムJinja2テンプレート（--chat-template-file）', '自定义 Jinja2 模板（通过 --chat-template-file 传递）', 'Modèle Jinja2 (--chat-template-file)'],
  '시스템 프롬프트 역할 전달 방식': ['System Prompt Role Mode', 'システムプロンプトの役割送信方式', '系统提示角色传递方式', 'Mode de rôle système'],
  '첫 user 메시지에 병합 (구형 Gemma 등 system 미지원 모델용)': ['Merge into first user message (Legacy Gemma, etc.)', '初回 user メッセージに統合（旧型Gemma向け）', '合并到首条 user 消息（兼容旧版 Gemma 等）', 'Fusionner au 1er message user (anciens modèles)'],
  '추론/Thinking 허용 (enable_thinking)': ['Allow Thinking (enable_thinking)', '推論 / Thinking 許可 (enable_thinking)', '允许思考/推理 (enable_thinking)', 'Autoriser Thinking (enable_thinking)'],
  'Qwen3 / Unsloth 모델의 <think> 추론 제어': ['Controls <think> reasoning on Qwen3 / Unsloth models', 'Qwen3 / Unsloth モデルの <think> 推論制御', '控制 Qwen3 / Unsloth 模型的 <think> 推理过程', 'Contrôle la réflexion <think> (Qwen3 / Unsloth)'],
  '다중 턴 사칭 자동 차단': ['Auto-block Multi-Turn Impersonation', '複数ターンなりすまし自動遮断', '自动拦截多轮代写/越权续写', 'Bloquer l’usurpation multi-tours'],
  '<|im_end|>, <end_of_turn> 자동 중단어 주입': ['Injects <|im_end|> and <end_of_turn> stop tokens', '<|im_end|> や <end_of_turn> を自動停止語として注入', '自动注入 <|im_end|>、<end_of_turn> 停止词', 'Injecte les jetons d’arrêt <|im_end|>, <end_of_turn>'],
  'Reasoning Effort (API / 추론 강도)': ['Reasoning Effort (API / Intensity)', '推論強度 (Reasoning Effort)', '推理强度 (Reasoning Effort)', 'Effort de raisonnement (API)'],
  '끔': ['Off', 'オフ', '关闭', 'Désactivé'],
  '낮음': ['Low', '低', '低', 'Faible'],
  '중간': ['Medium', '中', '中', 'Moyen'],
  '높음': ['High', '高', '高', 'Élevé'],
  '기본 샘플링': ['Basic Sampling', '基本サンプリング', '基础采样参数', 'Échantillonnage de base'],
  '샘플링 기본값으로 초기화': ['Reset sampling to defaults', 'サンプリングを既定値に戻す', '将采样重置为默认值', 'Réinitialiser l’échantillonnage'],
  '최대 출력 토큰 (-1 = 제한없음)': ['Max Output Tokens (-1 = Unlimited)', '最大出力トークン (-1 = 無制限)', '最大输出 Token (-1 = 无限制)', 'Jetons max en sortie (-1 = Illimité)'],
  '제한없음(-1)': ['Unlimited (-1)', '無制限 (-1)', '无限制 (-1)', 'Illimité (-1)'],
  '제한없음 (-1)': ['Unlimited (-1)', '無制限 (-1)', '无限制 (-1)', 'Illimité (-1)'],
  '칸의 숫자를 모두 지우고 원하는 값을 자유롭게 입력할 수 있습니다. -1을 입력하면 출력 길이 제한을 두지 않습니다.': ['Clear the field to enter any number freely. Enter -1 for unlimited output length.', '数値を消して任意の値を入力できます。-1で出力長制限なしになります。', '清空数字后可自由输入任意值；输入 -1 表示不限制输出长度。', 'Effacez le champ pour saisir une valeur librement (-1 = sans limite).'],
  '-1 (제한없음)': ['-1 (Unlimited)', '-1 (無制限)', '-1 (无限制)', '-1 (Illimité)'],
  '최대 출력 토큰': ['Max output tokens', '最大出力トークン', '最大输出 Token', 'Jetons de sortie max'],
  'Top-K (0=비활성)': ['Top-K (0=Off)', 'Top-K (0=無効)', 'Top-K (0=禁用)', 'Top-K (0=Inactif)'],
  'Min-P (Unsloth 권장 0.05)': ['Min-P (Unsloth Rec. 0.05)', 'Min-P (Unsloth推奨 0.05)', 'Min-P (Unsloth 推荐 0.05)', 'Min-P (Rec. Unsloth 0.05)'],
  'Typical-P (1=비활성)': ['Typical-P (1=Off)', 'Typical-P (1=無効)', 'Typical-P (1=禁用)', 'Typical-P (1=Inactif)'],
  'Top-N-Sigma (-1=비활성)': ['Top-N-Sigma (-1=Off)', 'Top-N-Sigma (-1=無効)', 'Top-N-Sigma (-1=禁用)', 'Top-N-Sigma (-1=Inactif)'],
  'Penalty 범위 (-1=전체)': ['Penalty Range (-1=All)', 'ペナルティ範囲 (-1=全体)', '惩罚范围 (-1=全部)', 'Portée pénalité (-1=Tout)'],
  '시드 (Seed, -1=랜덤)': ['Seed (-1=Random)', 'シード値 (-1=ランダム)', '随机种子 (-1=随机)', 'Graine (-1=Aléatoire)'],
  '고급 샘플링': ['Advanced Sampling', '詳細サンプリング', '高级采样参数', 'Échantillonnage avancé'],
  'Dynamic Temperature (동적 온도)': ['Dynamic Temperature', '動的温度 (Dynatemp)', '动态温度 (Dynatemp)', 'Température dynamique'],
  'Dynatemp 범위 (0=비활성)': ['Dynatemp Range (0=Off)', 'Dynatemp 範囲 (0=無効)', 'Dynatemp 范围 (0=禁用)', 'Plage Dynatemp (0=Inactif)'],
  'Dynatemp 지수 (Exponent)': ['Dynatemp Exponent', 'Dynatemp 指数', 'Dynatemp 指数', 'Exposant Dynatemp'],
  'DRY 반복 억제 샘플러 (문장·클리셰 복붙 방지 · 권장 배수 0.8)': ['DRY Repetition Penalty (Prevents clichés · Rec. 0.8)', 'DRY 反復抑制（重複表現防止・推奨倍率 0.8）', 'DRY 重复抑制采样（防车轱辘话 · 推荐 0.8）', 'Pénalité DRY (Anti-répétition · Rec. 0.8)'],
  'DRY 배수 (0=비활성)': ['DRY Multiplier (0=Off)', 'DRY 倍率 (0=無効)', 'DRY 倍率 (0=禁用)', 'Multiplicateur DRY (0=Inactif)'],
  '허용 길이 (Allowed Len)': ['Allowed Length', '許容長 (Allowed Len)', '允许长度 (Allowed Len)', 'Longueur autorisée'],
  '탐색 범위 (-1=전체)': ['Search Range (-1=All)', '探索範囲 (-1=全体)', '搜索范围 (-1=全部)', 'Portée de recherche (-1=Tout)'],
  'XTC 창의성 샘플러 (뻔한 토큰 제거)': ['XTC Creativity Sampler (Exclude Top Choices)', 'XTC 創造性サンプラー', 'XTC 创意采样器（排除常见词）', 'Échantillonneur créatif XTC'],
  '확률 (0=비활성)': ['Probability (0=Off)', '確率 (0=無効)', '概率 (0=禁用)', 'Probabilité (0=Inactif)'],
  '임계값 (Threshold)': ['Threshold', 'しきい値 (Threshold)', '阈值 (Threshold)', 'Seuil (Threshold)'],
  'Mirostat 엔트로피 제어': ['Mirostat Entropy Control', 'Mirostat エントロピー制御', 'Mirostat 熵控制', 'Contrôle d’entropie Mirostat'],
  '모드': ['Mode', 'モード', '模式', 'Mode'],
  'llama.cpp 샘플러 실행 순서 (세미콜론 `;` 구분)': ['llama.cpp Sampler Order (separated by `;`)', 'llama.cpp サンプラー実行順（`;` 区切り）', 'llama.cpp 采样器执行顺序（分号 `;` 分隔）', 'Ordre des échantillonneurs llama.cpp (`;`)'],
  '추가 중단 문자열 (줄바꿈으로 구분)': ['Extra Stop Strings (One per line)', '追加停止文字列（改行区切り）', '附加停止词（每行一个）', 'Chaînes d’arrêt (une par ligne)'],
  '토큰을 실시간 수신해 대기 시간과 프리징 최소화': ['Stream tokens in real time to minimize latency and UI stalls.', 'トークンを逐次受信し待ち時間やフリーズを最小限に抑えます。', '实时接收 Token，大幅减少等待时间与卡顿。', 'Reçoit les jetons en temps réel pour réduire la latence.'],
  'Adreno COOPMAT 비활성화 · 1토큰 검증 실패 시 CPU 자동 전환': ['Disables Adreno COOPMAT · Auto-falls back to CPU if 1-token self-check fails.', 'Adreno COOPMAT 無効化・検証失敗時はCPUへ自動フォールバック。', '禁用 Adreno COOPMAT · 单 Token 校验失败时自动切换 CPU。', 'Désactive Adreno COOPMAT · Repli auto vers CPU si échec.'],
  'llama.cpp 추론 분리 포맷 (--reasoning-format)': ['llama.cpp Reasoning Format (--reasoning-format)', 'llama.cpp 推論分離フォーマット', 'llama.cpp 推理分离格式 (--reasoning-format)', 'Format de raisonnement (--reasoning-format)'],
  'DeepSeek 분리 (권장)': ['DeepSeek Split (Recommended)', 'DeepSeek 分離（推奨）', 'DeepSeek 分离（推荐）', 'Séparation DeepSeek (Rec.)'],
  '원문 <think> 유지': ['Keep Raw <think>', '原文 <think> 保持', '保留原始 <think>', 'Garder <think> brut'],
  '서버 기본값': ['Server Default', 'サーバー既定', '服务器默认', 'Défaut serveur'],
  'llama.cpp 실시간 상태 · 출력 로그': ['llama.cpp Live Status · Output Logs', 'llama.cpp リアルタイム状態・出力ログ', 'llama.cpp 实时状态 · 运行日志', 'État temps réel · Journaux llama.cpp'],
  '현재 실행 중인 llama-server 없음': ['No llama-server currently running', '現在実行中の llama-server はありません', '当前没有正在运行的 llama-server', 'Aucun llama-server actif'],
  '(출력 로그 없음)': ['(No output logs)', '（出力ログなし）', '（暂无输出日志）', '(Aucun journal)'],
  '백업 · 데이터': ['Backup · Data', 'バックアップ・データ', '备份 · 数据', 'Sauvegarde · Données'],
  '기본 영구 저장': ['Default Persistent Storage', '基本永続保存', '默认持久保存', 'Stockage persistant standard'],
  '영구 보호 활성': ['Persistent Protection Active', '永続保護アクティブ', '持久保护已激活', 'Protection persistante active'],
  'RisuAI DB · 1:1 및 그룹 채팅 기록 · 장기기억(LTM) · 캐릭터 카드·에셋·로어북 · 세계관 · 프리셋·페르소나 · 통합 갤러리 · RPG Maker·Tyrano 게임·세이브 · 커스텀 CSV · 모듈 · API 키': [
    'RisuAI DB · 1:1 & Group Chats · Long-Term Memory (LTM) · Character Cards/Assets/Lorebooks · Worldviews · Presets/Personas · Unified Gallery · Games & Saves · Custom CSV · Modules · API Keys',
    'RisuAI DB・チャット履歴・長期記憶(LTM)・キャラ/ロアブック・世界観・プリセット・ギャラリー・ゲーム/セーブ・CSV・APIキー',
    'RisuAI DB · 单聊与群聊记录 · 长期记忆 (LTM) · 角色卡/素材/设定集 · 世界观 · 预设/人设 · 统一图库 · 游戏与存档 · CSV · 模块 · API 密钥',
    'RisuAI DB · Chats 1:1 & Groupe · Mémoire LTM · Cartes/Assets/Lorebooks · Univers · Préréglages/Personas · Galerie · Jeux/Sauvegardes · CSV · Modules · Clés API',
  ],
  'HTTP 응답/이미지 디스크 캐시 · 웹 Cache Storage · 세션 임시 데이터 · 설치 완료된 업데이트 APK 임시 파일': [
    'HTTP/Image disk cache · Web Cache Storage · Session temp data · Completed OTA APK installers',
    'HTTP/画像ディスクキャッシュ・Web Cache Storage・一時データ・インストール済み更新APK',
    'HTTP/图像磁盘缓存 · Web Cache Storage · 会话临时数据 · 已安装的更新 APK 临时文件',
    'Cache disque HTTP/Images · Cache Storage Web · Données temporaires · APK de mise à jour installés',
  ],
  'JSON 백업 내보내기 (토큰 제외)': ['Export JSON Backup (Excl. Tokens)', 'JSON バックアップ書き出し（キー除外）', '导出 JSON 备份（不含密钥）', 'Exporter sauvegarde JSON (sans clés)'],
  'JSON 백업 복원': ['Restore JSON Backup', 'JSON バックアップ復元', '从 JSON 备份恢复', 'Restaurer sauvegarde JSON'],
  '전체 대화 기록 초기화': ['Clear All Chat History', '全チャット履歴を削除', '清空全部聊天记录', 'Tout effacer l’historique'],
  '캐시 삭제 중...': ['Clearing cache...', 'キャッシュ削除中...', '正在清理缓存...', 'Nettoyage du cache...'],
  '캐시만 삭제': ['Clear Cache Only', 'キャッシュのみ削除', '仅清理缓存', 'Vider le cache uniquement'],
  '배경화면 선택': ['Select Wallpaper', '壁紙を選択', '选择壁纸', 'Choisir un fond d’écran'],
  '통합 갤러리에서 배경으로 쓸 이미지를 선택하세요': ['Pick an image from Unified Gallery as wallpaper', '統合ギャラリーから壁紙にする画像を選択してください', '从统一图库中选择一张图片作为壁纸', 'Sélectionnez une image de la galerie unifiée'],

  // Character Workshop Visual Appearance & Manual Outfit Switcher
  '이미지 전용 외형 · 의상 목록': ['Image-Only Appearance & Outfits', '画像専用の外見・衣装リスト', '仅图像专用外观 · 服装列表', 'Apparence & Tenues (Image uniquement)'],
  '대화 프롬프트 제외': ['Excluded from Chat Prompt', 'チャットプロンプト除外', '不计入对话提示词', 'Exclu du prompt de chat'],
  '아래 외형과 의상은 채팅 LLM 컨텍스트에 포함되지 않고, 채팅 중 [장면 생성] 시 이미지 프롬프트에만 반영됩니다.': [
    'Appearance and outfits below are excluded from chat LLM prompts and used only for [Generate Scene] image generation.',
    '以下の外見と衣装はチャットLLMには送信されず、[シーン生成]の画像プロンプトにのみ反映されます。',
    '下方外观和服装不会计入聊天大模型上下文，仅在聊天中点击 [生成场景] 时用于图像提示词。',
    'L’apparence et les tenues ci-dessous sont exclues du LLM de chat et utilisées uniquement pour [Générer scène].',
  ],
  '고정 외형 (머리색 · 눈동자 · 체형 · 인상)': ['Fixed Appearance (Hair · Eyes · Build · Features)', '固定外見（髪色・瞳・体型・印象）', '固定外观（发色 · 瞳色 · 体型 · 特征）', 'Apparence fixe (Cheveux · Yeux · Silhouette · Traits)'],
  '예: silver long hair, crimson eyes, slender build, calm expression (영문/태그 권장)': [
    'e.g. silver long hair, crimson eyes, slender build, calm expression (English tags recommended)',
    '例: silver long hair, crimson eyes, slender build, calm expression（英語/タグ推奨）',
    '例：silver long hair, crimson eyes, slender build, calm expression（推荐英文标签）',
    'Ex. : silver long hair, crimson eyes, slender build (anglais/tags recommandés)',
  ],
  '의상 추가': ['Add Outfit', '衣装を追加', '添加服装', 'Ajouter tenue'],
  '등록된 의상이 없습니다. 의상을 추가하면 채팅 중 이미지 생성 시 원하는 의상으로 수동 전환할 수 있습니다.': [
    'No outfits yet. Add outfits to manually switch clothing during in-chat scene generation.',
    '登録された衣装がありません。追加するとチャット中の画像生成で衣装を手動切替できます。',
    '暂无已登记服装。添加后可在聊天生成场景图时手动切换服装。',
    'Aucune tenue enregistrée. Ajoutez des tenues pour les changer lors de la génération d’image.',
  ],
  '현재 착용': ['Equipped', '着用中', '当前穿着', 'Équipée'],
  '착용 선택': ['Select', '着用選択', '选择穿着', 'Choisir'],
  '의상 이름 (예: 교복, 드레스)': ['Outfit name (e.g. School Uniform, Dress)', '衣装名（例: 制服、ドレス）', '服装名称（如：校服、礼服）', 'Nom de la tenue (ex. Uniforme, Robe)'],
  '의상 삭제': ['Delete outfit', '衣装を削除', '删除服装', 'Supprimer la tenue'],
  '의상 프롬프트 / 태그 (예: navy blazer, pleated skirt, white ribbon)': [
    'Outfit prompt / tags (e.g. navy blazer, pleated skirt, white ribbon)',
    '衣装プロンプト/タグ（例: navy blazer, pleated skirt, white ribbon）',
    '服装提示词 / 标签（如：navy blazer, pleated skirt, white ribbon）',
    'Prompt / tags de tenue (ex. navy blazer, pleated skirt)',
  ],
  '장면 의상 선택': ['Scene Outfit', 'シーン衣装', '场景服装选择', 'Tenue de scène'],
  '고정 외형 적용': ['Fixed Appearance Active', '固定外見適用中', '已启用固定外观', 'Apparence fixe active'],
  '의상 미지정': ['No Outfit (Follow Scene)', '衣装指定なし', '不指定服装', 'Aucune tenue'],

  // Extra On-Device & Game Player Labels
  'MV · MZ · Unity WebGL · Godot · Ren\'Py · Tyrano · HTML5': [
    "MV · MZ · Unity WebGL · Godot · Ren'Py · Tyrano · HTML5",
    "MV · MZ · Unity WebGL · Godot · Ren'Py · Tyrano · HTML5",
    "MV · MZ · Unity WebGL · Godot · Ren'Py · Tyrano · HTML5",
    "MV · MZ · Unity WebGL · Godot · Ren'Py · Tyrano · HTML5",
  ],
  '게임 제목 또는 엔진(MV, MZ, Unity, Godot, Ren\'Py, Tyrano, HTML5) 검색...': [
    "Search title or engine (MV, MZ, Unity, Godot, Ren'Py, Tyrano, HTML5)...",
    "タイトルやエンジン (MV, MZ, Unity, Godot, Ren'Py, Tyrano, HTML5) を検索...",
    "搜索游戏名称或引擎 (MV, MZ, Unity, Godot, Ren'Py, Tyrano, HTML5)...",
    "Rechercher titre ou moteur (MV, MZ, Unity, Godot, Ren'Py, Tyrano, HTML5)...",
  ],
  '등록된 게임이 아직 없습니다': ['No Games Added Yet', '登録されたゲームはまだありません', '暂未添加任何游戏', 'Aucun jeu ajouté'],
  '시스템 기본': ['System Default', 'システム既定', '系统默认', 'Système par défaut'],
  '앱 보관': ['App Storage', 'アプリ内保存', '应用内托管', 'Stockage appli'],
  '브라우저 보관': ['Browser Storage', 'ブラウザ保存', '浏览器存储', 'Stockage navigateur'],
  '외부 폴더': ['External Folder', '外部フォルダ', '外部目录', 'Dossier externe'],

  // Generic UI Words (applied only on whole Hangul word boundaries)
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

  // Optional Native PC Game Runtime Module & Direct Launch UI
  '선택형 네이티브 런타임 모듈': ['Optional Native Runtime Modules', '選択式ネイティブランタイム', '可选原生运行库模块', 'Modules d’exécution natifs optionnels'],
  '미설치 시 KORA 용량 0 MB': ['0 MB in KORA when not installed', '未インストール時は容量 0 MB', '未安装时 KORA 占用 0 MB', '0 Mo dans KORA si non installé'],
  'PC 게임 런타임 (Windows .exe)': ['PC Game Runtime (Windows .exe)', 'PCゲームランタイム (Windows .exe)', 'PC 游戏运行库 (Windows .exe)', 'Moteur de jeu PC (Windows .exe)'],
  'Unity PC · Unreal · RGSS · 키리키리 · Wolf RPG 직결 실행': [
    'Direct launch for Unity PC · Unreal · RGSS · Kirikiri · Wolf RPG',
    'Unity PC・Unreal・RGSS・吉里吉里・Wolf RPG を直接起動',
    '直连启动 Unity PC · Unreal · RGSS · 吉里吉里 · Wolf RPG',
    'Lancement direct Unity PC · Unreal · RGSS · Kirikiri · Wolf RPG',
  ],
  '미설치 · 0 MB': ['Not Installed · 0 MB', '未導入 · 0 MB', '未安装 · 0 MB', 'Non installé · 0 Mo'],
  '미설치 · KORA 용량 0 MB': ['Not Installed · 0 MB in KORA', '未導入 · KORA容量 0 MB', '未安装 · KORA 占用 0 MB', 'Non installé · 0 Mo'],
  '런타임 다운로드 중...': ['Downloading runtime...', 'ランタイムをダウンロード中...', '正在下载运行库...', 'Téléchargement du moteur...'],
  '초기 컨테이너 준비 (1회)': ['Prepare Initial Container (1x)', '初期コンテナ準備（初回のみ）', '准备初始容器（仅需一次）', 'Préparer le conteneur (1x)'],
  '제거 (용량 회수)': ['Uninstall (Reclaim Space)', 'アンインストール（容量解放）', '卸载（释放空间）', 'Désinstaller (Libérer l’espace)'],
  '상태 새로고침': ['Refresh Status', '状態を更新', '刷新状态', 'Actualiser l’état'],
  'Android 기기에서 선택 설치 및 제거가 가능합니다.': [
    'Optional install and uninstall are available on Android.',
    'Android端末で任意インストール・削除が可能です。',
    '可在 Android 设备上按需安装或卸载。',
    'Installation et désinstallation optionnelles disponibles sur Android.',
  ],
  '웹·WASM 내장 실행 + 선택형 PC(.exe) 런타임 직결 실행': [
    'Built-in Web/WASM Engine + Optional Direct PC (.exe) Runtime',
    '内蔵 Web/WASM 実行 ＋ 選択式 PC(.exe) 直接起動',
    '内置 Web/WASM 运行 + 可选 PC (.exe) 运行库直连启动',
    'Moteur Web/WASM intégré + Exécution directe PC (.exe)',
  ],
  'PC 게임 런타임 (Windows .exe 직결)': ['PC Game Runtime (Direct Windows .exe)', 'PCゲームランタイム (Windows .exe直結)', 'PC 游戏运行库（Windows .exe 直连）', 'Moteur de jeu PC (Direct .exe)'],
  '등록한 PC 게임을 윈도우 바탕화면 없이 바로 전체화면 실행합니다. (최초 실행 전 컨테이너 #1을 1회만 준비해 주세요)': [
    'Launches registered PC games straight to fullscreen with no Windows desktop. (Initialize Container #1 once before first run)',
    '登録したPCゲームをWindowsデスクトップ画面なしで直接フルスクリーン起動します。（初回のみコンテナ#1を準備してください）',
    '无需进入 Windows 桌面，直接全屏启动已登记的 PC 游戏。（首次运行前请先初始化容器 #1）',
    'Lance les jeux PC en plein écran sans bureau Windows. (Préparez le conteneur #1 une fois avant le 1er lancement)',
  ],
  'PC(.exe) 게임이 필요할 때만 선택적으로 설치할 수 있으며, 설치하지 않으면 용량을 전혀 차지하지 않습니다.': [
    'Install only when you want to play PC (.exe) games — takes 0 MB when not installed.',
    'PC(.exe)ゲームが必要な場合のみ任意で導入でき、未導入時は容量を一切消費しません。',
    '仅在需要运行 PC (.exe) 游戏时按需安装，不安装则完全不占用空间。',
    'Installez uniquement pour les jeux PC (.exe) — 0 Mo occupés sinon.',
  ],
  '컨테이너 준비': ['Setup Container', 'コンテナ準備', '准备容器', 'Préparer conteneur'],
  '제거': ['Remove', '削除', '移除', 'Retirer'],
  '게임 제목 또는 엔진(MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5) 검색...': [
    'Search title or engine (MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5)...',
    'タイトル・エンジン (MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5) を検索...',
    '搜索名称或引擎 (MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5)...',
    'Rechercher titre ou moteur (MV, MZ, Unity, Unreal, RGSS, Kirikiri, HTML5)...',
  ],
  '실행 파일 (.exe)': ['Executable (.exe)', '実行ファイル (.exe)', '可执行文件 (.exe)', 'Exécutable (.exe)'],
  '해상도': ['Resolution', '解像度', '分辨率', 'Résolution'],
  '컨테이너 ID': ['Container ID', 'コンテナ ID', '容器 ID', 'ID du conteneur'],
  '960x544 (고성능)': ['960x544 (Performance)', '960x544 (高性能)', '960x544 (高性能)', '960x544 (Perf.)'],
  'PC 런타임 상태 새로고침': ['Refresh PC runtime status', 'PCランタイム状態更新', '刷新 PC 运行库状态', 'Actualiser état moteur PC'],
};

const EXACT_MAP = new Map<string, [string, string, string, string]>(Object.entries(PHRASES));
const SORTED_ENTRIES = Object.entries(PHRASES).sort((a, b) => b[0].length - a[0].length);
const HAS_HANGUL_RE = /[\uac00-\ud7a3]/;

interface PatternRule {
  regex: RegExp;
  render: (m: RegExpMatchArray, idx: number, lang: ForeignLang) => string;
}

const PATTERN_RULES: PatternRule[] = [
  {
    regex: /^등록됨\s*(\d+)개$/,
    render: (m, idx) =>
      [
        `Registered: ${m[1]}`,
        `登録済み ${m[1]}件`,
        `已注册 ${m[1]} 个`,
        `Enregistrés : ${m[1]}`,
      ][idx],
  },
  {
    regex: /^저장공간\s*([\d.]+)\s*GB\s*여유$/,
    render: (m, idx) =>
      [
        `${m[1]} GB free storage`,
        `空き容量 ${m[1]} GB`,
        `可用存储 ${m[1]} GB`,
        `${m[1]} Go disponibles`,
      ][idx],
  },
  {
    regex: /^사용할\s*API\s*모델\s*\((\d+)개\s*불러옴\)$/,
    render: (m, idx) =>
      [
        `API Model (${m[1]} loaded)`,
        `使用するAPIモデル（${m[1]}件取得）`,
        `选择 API 模型（已加载 ${m[1]} 个）`,
        `Modèle API (${m[1]} chargés)`,
      ][idx],
  },
  {
    regex: /^전체\s*\((\d+)\)$/,
    render: (m, idx) => [`All (${m[1]})`, `すべて (${m[1]})`, `全部 (${m[1]})`, `Tout (${m[1]})`][idx],
  },
  {
    regex: /^LLM\s*채팅\s*\((\d+)\)$/,
    render: (m, idx) =>
      [`LLM Chat (${m[1]})`, `LLMチャット (${m[1]})`, `LLM 聊天 (${m[1]})`, `Chat LLM (${m[1]})`][idx],
  },
  {
    regex: /^비전\s*mmproj\s*\((\d+)\)$/,
    render: (m, idx) =>
      [`Vision mmproj (${m[1]})`, `ビジョン mmproj (${m[1]})`, `视觉 mmproj (${m[1]})`, `Vision mmproj (${m[1]})`][idx],
  },
  {
    regex: /^통합\s*갤러리\s*\((\d+)(장|개)\)$/,
    render: (m, idx) =>
      [
        `Unified Gallery (${m[1]})`,
        `統合ギャラリー (${m[1]}件)`,
        `统一图库 (${m[1]})`,
        `Galerie (${m[1]})`,
      ][idx],
  },
  {
    regex: /^영상\s*(\d+)$/,
    render: (m, idx) =>
      [`Videos ${m[1]}`, `動画 ${m[1]}`, `视频 ${m[1]}`, `Vidéos ${m[1]}`][idx],
  },
  {
    regex: /^(\d+)(장|개)\s*선택$/,
    render: (m, idx) =>
      [`${m[1]} selected`, `${m[1]}件選択中`, `已选 ${m[1]} 项`, `${m[1]} sélectionnés`][idx],
  },
  {
    regex: /^(\d+)(장|개)$/,
    render: (m, idx) =>
      [`${m[1]} items`, `${m[1]}件`, `${m[1]} 项`, `${m[1]} éléments`][idx],
  },
  {
    regex: /^기본\s*툴:\s*(.+)$/,
    render: (m, idx, lang) => {
      const rest = translateKoreanText(m[1], lang);
      return [`Default Tool: ${rest}`, `既定ツール: ${rest}`, `默认工具: ${rest}`, `Outil par défaut : ${rest}`][idx];
    },
  },
  {
    regex: /^테마:\s*(.+)$/,
    render: (m, idx, lang) => {
      const rest = translateKoreanText(m[1], lang);
      return [`Theme: ${rest}`, `テーマ: ${rest}`, `主题: ${rest}`, `Thème : ${rest}`][idx];
    },
  },
  {
    regex: /^·\s*선택됨\s*\(자동\s*로드\)$/,
    render: (_m, idx) =>
      [
        '· Selected (Auto-load)',
        '· 選択中（自動ロード）',
        '· 已选（自动加载）',
        '· Sélectionné (Auto)',
      ][idx],
  },
  {
    regex: /^·\s*실행\s*중$/,
    render: (_m, idx) => [`· Running`, `· 実行中`, `· 运行中`, `· Actif`][idx],
  },
  {
    regex: /^새\s*(이미지|미디어)\s*(\d+)(장|개)를\s*불러왔습니다\.$/,
    render: (m, idx) =>
      [
        `Loaded ${m[2]} new media item(s).`,
        `新しいメディア ${m[2]}件を読み込みました。`,
        `已加载 ${m[2]} 个新媒体。`,
        `${m[2]} nouveaux médias chargés.`,
      ][idx],
  },
  {
    regex: /^글자\s*(\d+)px\s*·\s*줄간격\s*([\d.]+)\s*·\s*(.+)$/,
    render: (m, idx, lang) => {
      const sendMode = m[3].includes('버튼')
        ? ['Send Button', 'ボタン送信', '按钮发送', 'Bouton Envoyer'][idx]
        : m[3].includes('Enter')
          ? ['Enter to Send', 'Enter送信', 'Enter 发送', 'Entrée pour envoyer'][idx]
          : translateKoreanText(m[3], lang);
      return [
        `Font ${m[1]}px · Line ${m[2]} · ${sendMode}`,
        `文字 ${m[1]}px · 行間 ${m[2]} · ${sendMode}`,
        `字号 ${m[1]}px · 行距 ${m[2]} · ${sendMode}`,
        `Texte ${m[1]}px · Interligne ${m[2]} · ${sendMode}`,
      ][idx];
    },
  },
  {
    regex: /^앱\s*v([^\s·]+)\s*·\s*RPG Maker\s*([^\s·]+)\s*·\s*RisuAI\s*(.+)$/,
    render: (m, idx) => {
      const builtIn = ['Built-in', '内蔵', '内置', 'Intégré'][idx];
      const rpg = m[2] === '내장' ? builtIn : m[2];
      const risu = m[3] === '내장' ? builtIn : m[3];
      return [
        `App v${m[1]} · RPG Maker ${rpg} · RisuAI ${risu}`,
        `アプリ v${m[1]} · RPG Maker ${rpg} · RisuAI ${risu}`,
        `应用 v${m[1]} · RPG Maker ${rpg} · RisuAI ${risu}`,
        `Appli v${m[1]} · RPG Maker ${rpg} · RisuAI ${risu}`,
      ][idx];
    },
  },
  {
    regex: /^통합\s*APK\s*설치\s*\((.+)\)$/,
    render: (m, idx) => {
      const latest = ['Latest', '最新', '最新', 'Dernière'][idx];
      const ver = m[1] === 'v최신' ? latest : m[1];
      return [
        `Install Unified APK (${ver})`,
        `統合 APK をインストール (${ver})`,
        `安装统合 APK (${ver})`,
        `Installer l’APK unifié (${ver})`,
      ][idx];
    },
  },
  {
    regex: /^사용자\s*서체:\s*(.+)$/,
    render: (m, idx) =>
      [
        `Custom Font: ${m[1]}`,
        `カスタムフォント: ${m[1]}`,
        `自定义字体: ${m[1]}`,
        `Police personnalisée : ${m[1]}`,
      ][idx],
  },
  {
    regex: /^활성:\s*(.+?)\s*\(([^)]+)\)\s*·\s*보유\s*(\d+)개$/,
    render: (m, idx) =>
      [
        `Active: ${m[1]} (${m[2]}) · ${m[3]} saved`,
        `有効: ${m[1]} (${m[2]}) · 保有 ${m[3]}件`,
        `启用: ${m[1]} (${m[2]}) · 共 ${m[3]} 个`,
        `Actif : ${m[1]} (${m[2]}) · ${m[3]} enregistrés`,
      ][idx],
  },
  {
    regex: /^사용\s*안\s*함\s*\(프리셋\s*미적용\s*·\s*보유\s*(\d+)개\)$/,
    render: (m, idx) =>
      [
        `Disabled (No preset · ${m[1]} saved)`,
        `無効（プリセット未適用・保有 ${m[1]}件）`,
        `已停用（未应用预设 · 共 ${m[1]} 个）`,
        `Désactivé (Aucun préréglage · ${m[1]} enregistrés)`,
      ][idx],
  },
  {
    regex: /^프롬프트\s*블록\s*(\d+)\s*·\s*토글\s*(\d+)\s*·\s*정규식\s*(\d+)$/,
    render: (m, idx) =>
      [
        `Prompt Blocks ${m[1]} · Toggles ${m[2]} · Regex ${m[3]}`,
        `プロンプトブロック ${m[1]} · トグル ${m[2]} · 正規表現 ${m[3]}`,
        `提示词块 ${m[1]} · 开关 ${m[2]} · 正则 ${m[3]}`,
        `Blocs ${m[1]} · Bascules ${m[2]} · Regex ${m[3]}`,
      ][idx],
  },
  {
    regex: /^키\s*입력\s*확인됨\s*\((.+?)\s*·\s*(\d+)자\)$/,
    render: (m, idx) =>
      [
        `Key detected (${m[1]} · ${m[2]} chars)`,
        `キー入力確認済み (${m[1]} · ${m[2]}文字)`,
        `密钥已识别 (${m[1]} · ${m[2]} 字符)`,
        `Clé détectée (${m[1]} · ${m[2]} car.)`,
      ][idx],
  },
  {
    regex: /^현재\s*선택된\s*이미지\s*엔진\(([^)]+)\)\s*연결\s*확인$/,
    render: (m, idx) =>
      [
        `Test Active Image Engine (${m[1]})`,
        `選択中の画像エンジン(${m[1]})の接続テスト`,
        `测试当前图像引擎 (${m[1]}) 连接`,
        `Tester le moteur d’image actif (${m[1]})`,
      ][idx],
  },
  {
    regex: /^컨텍스트\s*(\d+)\s*·\s*KV\(([^)]+)\)\s*·\s*FA\s*(.+)$/,
    render: (m, idx) =>
      [
        `Context ${m[1]} · KV(${m[2]}) · FA ${m[3]}`,
        `コンテキスト ${m[1]} · KV(${m[2]}) · FA ${m[3]}`,
        `上下文 ${m[1]} · KV(${m[2]}) · FA ${m[3]}`,
        `Contexte ${m[1]} · KV(${m[2]}) · FA ${m[3]}`,
      ][idx],
  },
  {
    regex: /^실행\s*중:\s*(.+)$/,
    render: (m, idx) =>
      [`Running: ${m[1]}`, `実行中: ${m[1]}`, `运行中: ${m[1]}`, `Actif : ${m[1]}`][idx],
  },
  {
    regex: /^실행\s*중\s*\(([^)]+)\)\s*·\s*(.+)$/,
    render: (m, idx) =>
      [
        `Running (${m[1]}) · ${m[2]}`,
        `実行中 (${m[1]}) · ${m[2]}`,
        `运行中 (${m[1]}) · ${m[2]}`,
        `En cours (${m[1]}) · ${m[2]}`,
      ][idx],
  },
  {
    regex: /^예상\s*KV\s*캐시\s*점유:\s*약\s*([\d,]+)\s*MB$/,
    render: (m, idx) =>
      [
        `Est. KV Cache: ~${m[1]} MB`,
        `推定KVキャッシュ: 約 ${m[1]} MB`,
        `预计 KV 缓存占用: 约 ${m[1]} MB`,
        `Cache KV estimé : ~${m[1]} Mo`,
      ][idx],
  },
  {
    regex: /^입력\s*허용\s*약\s*([\d,]+)\s*tok\s*·\s*응답\s*예약\s*([\d,]+)\s*tok$/,
    render: (m, idx) =>
      [
        `Input budget ~${m[1]} tok · Reply reserve ${m[2]} tok`,
        `入力上限 約 ${m[1]} tok · 応答枠 ${m[2]} tok`,
        `输入上限约 ${m[1]} tok · 回复预留 ${m[2]} tok`,
        `Entrée ~${m[1]} tok · Réserve réponse ${m[2]} tok`,
      ][idx],
  },
  {
    regex: /^최근\s*(\d+)개\s*\((\d+)왕복\)$/,
    render: (m, idx) =>
      [
        `Last ${m[1]} (${m[2]} turns)`,
        `直近 ${m[1]}件 (${m[2]}往復)`,
        `最近 ${m[1]} 条 (${m[2]} 轮)`,
        `${m[1]} derniers (${m[2]} tours)`,
      ][idx],
  },
  {
    regex: /^변경된\s*로더·KV\s*캐시\s*설정으로\s*(.+?)\s*재적용$/,
    render: (m, idx) =>
      [
        `Apply Loader & KV Settings to ${m[1]}`,
        `変更した設定を ${m[1]} に再適用`,
        `应用加载器与 KV 设置并重启 ${m[1]}`,
        `Appliquer réglages à ${m[1]}`,
      ][idx],
  },
  {
    regex: /^템플릿:\s*(.+?)\s*·\s*Jinja\s*(ON|OFF)\s*·\s*Thinking\s*(ON|OFF)$/,
    render: (m, idx) =>
      [
        `Template: ${m[1]} · Jinja ${m[2]} · Thinking ${m[3]}`,
        `テンプレート: ${m[1]} · Jinja ${m[2]} · Thinking ${m[3]}`,
        `模板: ${m[1]} · Jinja ${m[2]} · Thinking ${m[3]}`,
        `Modèle : ${m[1]} · Jinja ${m[2]} · Thinking ${m[3]}`,
      ][idx],
  },
  {
    regex: /^최대\s*토큰:\s*(.+)$/,
    render: (m, idx, lang) => {
      const rest = translateKoreanText(m[1], lang);
      return [
        `Max Tokens: ${rest}`,
        `最大トークン: ${rest}`,
        `最大 Token: ${rest}`,
        `Jetons max : ${rest}`,
      ][idx];
    },
  },
  {
    regex: /^SSE\s*(ON|OFF)\s*·\s*대기\s*(\d+)s\s*·\s*Vulkan\s*안전모드\s*(ON|OFF)$/,
    render: (m, idx) =>
      [
        `SSE ${m[1]} · Timeout ${m[2]}s · Vulkan Safe ${m[3]}`,
        `SSE ${m[1]} · 待機 ${m[2]}s · Vulkanセーフ ${m[3]}`,
        `SSE ${m[1]} · 超时 ${m[2]}s · Vulkan 安全 ${m[3]}`,
        `SSE ${m[1]} · Délai ${m[2]}s · Mode sûr Vulkan ${m[3]}`,
      ][idx],
  },
  {
    regex: /^대화\s*(\d+)건\s*·\s*등록\s*모델\s*(\d+)개\s*·\s*상한선\s*없음$/,
    render: (m, idx) =>
      [
        `${m[1]} chats · ${m[2]} models · Unlimited`,
        `会話 ${m[1]}件 · 登録モデル ${m[2]}件 · 上限なし`,
        `${m[1]} 条对话 · ${m[2]} 个模型 · 无上限`,
        `${m[1]} chats · ${m[2]} modèles · Illimité`,
      ][idx],
  },
  {
    regex: /^사용\s*중\s*([\d.]+)\s*MB(?:\s*·\s*(.+))?$/,
    render: (m, idx, lang) => {
      const suffix = m[2] ? translateKoreanText(m[2], lang) : '';
      return [
        `Used ${m[1]} MB${suffix ? ` · ${suffix}` : ''}`,
        `使用中 ${m[1]} MB${suffix ? ` · ${suffix}` : ''}`,
        `已用 ${m[1]} MB${suffix ? ` · ${suffix}` : ''}`,
        `Utilisé ${m[1]} Mo${suffix ? ` · ${suffix}` : ''}`,
      ][idx];
    },
  },
  {
    regex: /^의상\s*목록\s*\((\d+)\)$/,
    render: (m, idx) =>
      [
        `Outfits (${m[1]})`,
        `衣装リスト (${m[1]})`,
        `服装列表 (${m[1]})`,
        `Tenues (${m[1]})`,
      ][idx],
  },
  {
    regex: /^의상\s*(\d+)$/,
    render: (m, idx) =>
      [`Outfit ${m[1]}`, `衣装 ${m[1]}`, `服装 ${m[1]}`, `Tenue ${m[1]}`][idx],
  },
  {
    regex: /^설치됨(?:\s*·\s*(.+))?$/,
    render: (m, idx) =>
      [
        `Installed${m[1] ? ` · ${m[1]}` : ''}`,
        `導入済み${m[1] ? ` · ${m[1]}` : ''}`,
        `已安装${m[1] ? ` · ${m[1]}` : ''}`,
        `Installé${m[1] ? ` · ${m[1]}` : ''}`,
      ][idx],
  },
  {
    regex: /^선택\s*설치\s*\((.+)\)$/,
    render: (m, idx) =>
      [
        `Optional Install (${m[1]})`,
        `任意インストール (${m[1]})`,
        `可选安装 (${m[1]})`,
        `Installation optionnelle (${m[1]})`,
      ][idx],
  },
  {
    regex: /^PC\s*실행\s*설정\s*·\s*([^\s·]+)\s*·\s*컨테이너\s*#(\d+)$/,
    render: (m, idx) =>
      [
        `PC Launch Config · ${m[1]} · Container #${m[2]}`,
        `PC起動設定 · ${m[1]} · コンテナ #${m[2]}`,
        `PC 启动设置 · ${m[1]} · 容器 #${m[2]}`,
        `Config PC · ${m[1]} · Conteneur #${m[2]}`,
      ][idx],
  },
  {
    regex: /^컨테이너\s*#(\d+)$/,
    render: (m, idx) =>
      [`Container #${m[1]}`, `コンテナ #${m[1]}`, `容器 #${m[1]}`, `Conteneur #${m[1]}`][idx],
  },
];

function isHangulChar(ch: string | undefined): boolean {
  return Boolean(ch && HAS_HANGUL_RE.test(ch));
}

function replaceAtHangulWordBoundaries(input: string, target: string, replacement: string): string {
  let startIdx = 0;
  let result = '';
  while (startIdx < input.length) {
    const foundIdx = input.indexOf(target, startIdx);
    if (foundIdx === -1) {
      result += input.slice(startIdx);
      break;
    }
    const prevChar = foundIdx > 0 ? input[foundIdx - 1] : undefined;
    const nextChar =
      foundIdx + target.length < input.length ? input[foundIdx + target.length] : undefined;
    if (!isHangulChar(prevChar) && !isHangulChar(nextChar)) {
      result += input.slice(startIdx, foundIdx) + replacement;
    } else {
      result += input.slice(startIdx, foundIdx + target.length);
    }
    startIdx = foundIdx + target.length;
  }
  return result;
}

export function translateKoreanText(raw: string, lang: AppLanguage): string {
  if (lang === 'ko' || !raw || !HAS_HANGUL_RE.test(raw)) return raw;
  const idx = LANG_INDEX[lang];
  const trimmed = raw.trim();

  const exact = EXACT_MAP.get(trimmed);
  if (exact) {
    return raw.replace(trimmed, exact[idx]);
  }

  for (const rule of PATTERN_RULES) {
    const m = trimmed.match(rule.regex);
    if (m) {
      return raw.replace(trimmed, rule.render(m, idx, lang));
    }
  }

  let out = raw;
  for (const [ko, translations] of SORTED_ENTRIES) {
    if (ko.length < 2) continue;
    if (out.includes(ko)) {
      out = replaceAtHangulWordBoundaries(out, ko, translations[idx]);
      if (!HAS_HANGUL_RE.test(out)) break;
    }
  }
  return out;
}

const originalTextMap = new WeakMap<Text, string>();
const lastAppliedTextMap = new WeakMap<Text, string>();
const originalAttrMap = new WeakMap<Element, Map<string, string>>();
const lastAppliedAttrMap = new WeakMap<Element, Map<string, string>>();
let activeObserver: MutationObserver | null = null;
let currentLang: AppLanguage = 'ko';
let isApplying = false;

function isTextNodeExempt(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (
    tag === 'SCRIPT' ||
    tag === 'STYLE' ||
    tag === 'CODE' ||
    tag === 'PRE' ||
    tag === 'TEXTAREA' ||
    tag === 'INPUT' ||
    tag === 'NOSCRIPT'
  ) {
    return true;
  }
  return Boolean(el.closest('[data-no-i18n="true"], [contenteditable="true"]'));
}

function isAttrExempt(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') {
    return true;
  }
  return Boolean(el.closest('[data-no-i18n="true"], [contenteditable="true"]'));
}

function getContiguousTextRun(node: Text): Text[] {
  let first: Node = node;
  while (first.previousSibling && first.previousSibling.nodeType === Node.TEXT_NODE) {
    first = first.previousSibling;
  }
  const run: Text[] = [];
  let cur: Node | null = first;
  while (cur && cur.nodeType === Node.TEXT_NODE) {
    run.push(cur as Text);
    cur = cur.nextSibling;
  }
  return run;
}

function processSingleTextNode(node: Text, lang: AppLanguage): void {
  const parent = node.parentElement;
  if (!parent || isTextNodeExempt(parent)) return;

  if (lang === 'ko') {
    const saved = originalTextMap.get(node);
    if (saved !== undefined && node.nodeValue !== saved) {
      node.nodeValue = saved;
    }
    lastAppliedTextMap.delete(node);
    return;
  }

  const currentVal = node.nodeValue || '';
  const lastApplied = lastAppliedTextMap.get(node);
  if (!originalTextMap.has(node)) {
    if (!HAS_HANGUL_RE.test(currentVal)) return;
    originalTextMap.set(node, currentVal);
  } else if (currentVal !== lastApplied) {
    if (!HAS_HANGUL_RE.test(currentVal)) {
      originalTextMap.delete(node);
      lastAppliedTextMap.delete(node);
      return;
    }
    // React genuinely updated this text node to new Korean text; refresh stored source
    originalTextMap.set(node, currentVal);
  }

  const source = originalTextMap.get(node);
  if (!source) return;
  const translated = translateKoreanText(source, lang);
  lastAppliedTextMap.set(node, translated);
  if (translated !== node.nodeValue) {
    node.nodeValue = translated;
  }
}

function processTextRun(run: Text[], lang: AppLanguage): void {
  if (run.length === 0) return;
  if (run.length === 1) {
    processSingleTextNode(run[0], lang);
    return;
  }
  const parent = run[0].parentElement;
  if (!parent || isTextNodeExempt(parent)) return;

  if (lang === 'ko') {
    for (const node of run) {
      const saved = originalTextMap.get(node);
      if (saved !== undefined && node.nodeValue !== saved) {
        node.nodeValue = saved;
      }
      lastAppliedTextMap.delete(node);
    }
    return;
  }

  const hasAnyRelevant = run.some(
    (node) => HAS_HANGUL_RE.test(node.nodeValue || '') || originalTextMap.has(node)
  );
  if (!hasAnyRelevant) return;

  for (const node of run) {
    const curVal = node.nodeValue || '';
    const lastApplied = lastAppliedTextMap.get(node);
    if (!originalTextMap.has(node)) {
      originalTextMap.set(node, curVal);
    } else if (lastApplied !== undefined && curVal !== lastApplied) {
      // React updated this specific sibling node (e.g. counter number or label fragment)
      originalTextMap.set(node, curVal);
    }
  }

  const joinedSource = run
    .map((node) => originalTextMap.get(node) ?? node.nodeValue ?? '')
    .join('');

  if (!HAS_HANGUL_RE.test(joinedSource)) {
    for (const node of run) {
      const lastApplied = lastAppliedTextMap.get(node);
      if (lastApplied !== undefined && node.nodeValue === lastApplied) {
        const savedOriginal = originalTextMap.get(node);
        if (savedOriginal !== undefined) {
          node.nodeValue = savedOriginal;
        }
      }
      originalTextMap.set(node, node.nodeValue ?? '');
      lastAppliedTextMap.delete(node);
    }
    return;
  }

  const translated = translateKoreanText(joinedSource, lang);
  lastAppliedTextMap.set(run[0], translated);
  if (run[0].nodeValue !== translated) {
    run[0].nodeValue = translated;
  }
  for (let i = 1; i < run.length; i++) {
    const tail = run[i];
    lastAppliedTextMap.set(tail, '');
    if (tail.nodeValue !== '') {
      tail.nodeValue = '';
    }
  }
}

const TRANSLATABLE_ATTRS = ['placeholder', 'aria-label', 'title', 'label'] as const;

function processElementAttrs(el: Element, lang: AppLanguage): void {
  if (isAttrExempt(el)) return;
  let savedAttrs = originalAttrMap.get(el);
  let appliedAttrs = lastAppliedAttrMap.get(el);

  if (lang === 'ko') {
    if (savedAttrs) {
      for (const [attr, orig] of savedAttrs.entries()) {
        if (el.getAttribute(attr) !== orig) {
          el.setAttribute(attr, orig);
        }
      }
    }
    lastAppliedAttrMap.delete(el);
    return;
  }

  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (!val) continue;
    if (!savedAttrs) {
      savedAttrs = new Map<string, string>();
      originalAttrMap.set(el, savedAttrs);
    }
    if (!appliedAttrs) {
      appliedAttrs = new Map<string, string>();
      lastAppliedAttrMap.set(el, appliedAttrs);
    }
    const prevApplied = appliedAttrs.get(attr);
    if (!savedAttrs.has(attr)) {
      if (!HAS_HANGUL_RE.test(val)) continue;
      savedAttrs.set(attr, val);
    } else if (val !== prevApplied) {
      if (!HAS_HANGUL_RE.test(val)) {
        savedAttrs.delete(attr);
        appliedAttrs.delete(attr);
        continue;
      }
      savedAttrs.set(attr, val);
    }
    const orig = savedAttrs.get(attr);
    if (!orig) continue;
    const translated = translateKoreanText(orig, lang);
    appliedAttrs.set(attr, translated);
    if (translated !== val) {
      el.setAttribute(attr, translated);
    }
  }
}

function walkSubtree(root: Node, lang: AppLanguage): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextRun(getContiguousTextRun(root as Text), lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (isAttrExempt(el)) return;
  processElementAttrs(el, lang);

  const walker = document.createTreeWalker(
    el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );
  const visitedTextNodes = new Set<Text>();
  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      const txt = cur as Text;
      if (!visitedTextNodes.has(txt)) {
        const run = getContiguousTextRun(txt);
        for (const n of run) visitedTextNodes.add(n);
        processTextRun(run, lang);
      }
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
      const seenHeads = new Set<Text>();
      for (const m of mutations) {
        if (m.type === 'characterData' && m.target.nodeType === Node.TEXT_NODE) {
          const run = getContiguousTextRun(m.target as Text);
          if (!seenHeads.has(run[0])) {
            seenHeads.add(run[0]);
            processTextRun(run, currentLang);
          }
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === Node.TEXT_NODE) {
              const run = getContiguousTextRun(n as Text);
              if (!seenHeads.has(run[0])) {
                seenHeads.add(run[0]);
                processTextRun(run, currentLang);
              }
            } else {
              walkSubtree(n, currentLang);
            }
          });
          if (m.addedNodes.length === 0 && m.removedNodes.length > 0 && m.target.nodeType === Node.ELEMENT_NODE) {
            let c: Node | null = m.target.firstChild;
            while (c) {
              if (c.nodeType === Node.TEXT_NODE) {
                const run = getContiguousTextRun(c as Text);
                if (!seenHeads.has(run[0])) {
                  seenHeads.add(run[0]);
                  processTextRun(run, currentLang);
                }
              }
              c = c.nextSibling;
            }
          }
        } else if (m.type === 'attributes' && m.target.nodeType === Node.ELEMENT_NODE) {
          processElementAttrs(m.target as Element, currentLang);
        }
      }
    } finally {
      activeObserver?.takeRecords();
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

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
  'Kora Studio': ['Kora Studio', 'Kora Studio', 'Kora Studio', 'Kora Studio'],
  '코라 스튜디오': ['Kora Studio', 'Kora Studio', 'Kora Studio', 'Kora Studio'],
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
  'Nightmare · WebUI 결과물': ['Nightmare · WebUI Outputs', 'Nightmare・WebUI 画像', 'Nightmare · WebUI 作品', 'Nightmare · WebUI'],
  'Nightmare · WebUI 결과물 자동 수집': ['Auto-collect Nightmare & WebUI outputs', 'Nightmare・WebUI 画像を自動収集', '自动收集 Nightmare 与 WebUI 作品', 'Collecte auto Nightmare & WebUI'],
  'Nightmare · WebUI 이미지 · 영상 자동 수집': ['Auto-collect Nightmare & WebUI images/videos', 'Nightmare・WebUI 画像・動画を自動収集', '自动收集 Nightmare 与 WebUI 图像和视频', 'Collecte auto images/vidéos'],
  '나이트메어 · 웹UI 결과물': ['Nightmare · WebUI Outputs', 'Nightmare・WebUI 画像', 'Nightmare · WebUI 作品', 'Nightmare · WebUI'],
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
  '준비됨 (8820)': ['Ready (8820)', '準備完了 (8820)', '就绪 (8820)', 'Prêt (8820)'],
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
  '기본 내장 연결 · 외부 LAN Nightmare 사용 시에만 입력하세요.': [
    'Built-in connection by default · Only fill when connecting to an external LAN Nightmare server.',
    '標準は内蔵接続です。外部LANのNightmareを使う場合のみ入力してください。',
    '默认使用内置引擎 · 仅在连接外部局域网 Nightmare 时填写。',
    'Connexion intégrée par défaut · Remplir uniquement pour un serveur LAN externe.',
  ],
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
  'Nightmare 또는 WebUI 브라우저에서 이미지나 영상을 생성하면 이곳에 모입니다.': [
    'Images and videos from Nightmare or WebUI Browser appear here automatically.',
    'NightmareやWebUIブラウザで生成した画像・動画がここに自動で集まります。',
    '在 Nightmare 或 WebUI 浏览器生成的图像和视频将自动汇集于此。',
    'Les images et vidéos générées via Nightmare ou WebUI apparaissent ici.',
  ],
  'Nightmare 열기': ['Open Nightmare', 'Nightmareを開く', '打开 Nightmare', 'Ouvrir Nightmare'],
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
    render: (m, idx) =>
      [`Default Tool: ${m[1]}`, `既定ツール: ${m[1]}`, `默认工具: ${m[1]}`, `Outil par défaut : ${m[1]}`][idx],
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

function processTextNode(node: Text, lang: AppLanguage): void {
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
  } else if (currentVal !== lastApplied && HAS_HANGUL_RE.test(currentVal)) {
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
    } else if (val !== prevApplied && HAS_HANGUL_RE.test(val)) {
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
    processTextNode(root as Text, lang);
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

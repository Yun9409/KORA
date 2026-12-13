/*
 * Kora Studio Wine / Proton IME & Realtime Memory Cheat Bridge (kora_ime_bridge.c)
 *
 * Lightweight background Win32 helper launched alongside PC games inside GameNative (Wine / Proton).
 *
 * Capabilities:
 *   1) Korean / Unicode IME Bridge:
 *      Watches Download/KoraPcGames/ime/msg_*.bin written by KoraPcImeOverlayService on Android
 *      and injects UTF-16LE text directly into the foreground game window via SendInput
 *      (KEYEVENTF_UNICODE), Win32 Clipboard (CF_UNICODETEXT + Ctrl+V), or PostMessageW(WM_CHAR).
 *   2) Realtime Memory Cheat Engine (Cheat Engine style):
 *      Watches Download/KoraPcGames/ime/cheat_cmd.bin and writes results to cheat_res.txt.
 *      Supports auto foreground game detection, multi-type scanning (Auto: Int32+Float+Double,
 *      Int32, Float, Double, Int64, Int16), exact & fuzzy next scans (inc/dec/chg/unchg),
 *      single/batch value editing, and continuous value freezing.
 *
 * Compile 64-bit (recommended for GameNative / WoW64 — scans BOTH 64-bit & 32-bit games):
 *   x86_64-w64-mingw32-gcc -O2 -Wall -Wextra -mwindows -municode -s \
 *     scripts/kora-ime-bridge/kora_ime_bridge.c \
 *     -o android/app/src/main/assets/kora_ime_bridge64.exe \
 *     -luser32 -lkernel32
 *
 * Compile 32-bit fallback (for pure 32-bit Wine/Proton prefixes):
 *   i686-w64-mingw32-gcc -O2 -Wall -Wextra -mwindows -municode -s \
 *     scripts/kora-ime-bridge/kora_ime_bridge.c \
 *     -o android/app/src/main/assets/kora_ime_bridge.exe \
 *     -luser32 -lkernel32
 */

#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN

#include <windows.h>
#include <tlhelp32.h>
#include <stdint.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <math.h>

#ifndef MAPVK_VK_TO_VSC
#define MAPVK_VK_TO_VSC 0
#endif

/* ---------------- IME Bridge Constants ---------------- */

#define KORA_MAGIC_0 'K'
#define KORA_MAGIC_1 'I'
#define KORA_MAGIC_2 'M'
#define KORA_MAGIC_3 '1'

#define KORA_MODE_UNICODE_SENDINPUT 0
#define KORA_MODE_CLIPBOARD_PASTE   1
#define KORA_MODE_WM_CHAR_POST      2

#define KORA_FLAG_SEND_ENTER  0x01
#define KORA_FLAG_SELECT_ALL  0x02

#define MAX_PAYLOAD_BYTES (65536 + 16)
#define POLL_INTERVAL_MS  45

/* ---------------- Cheat Engine Constants ---------------- */

#define VAL_AUTO 0
#define VAL_I32  1
#define VAL_F32  2
#define VAL_F64  3
#define VAL_I64  4
#define VAL_I16  5

#define OP_EQ    0
#define OP_INC   1
#define OP_DEC   2
#define OP_CHG   3
#define OP_UNCHG 4

#define MAX_SCAN_HITS      250000
#define MAX_DISPLAY_HITS   40
#define MAX_FREEZE_ENTRIES 32
#define MAX_PROC_LIST      32
#define SCAN_CHUNK_BYTES   (1024 * 1024)
#define MAX_REGION_BYTES   (256ULL * 1024ULL * 1024ULL)
#define FREEZE_INTERVAL_MS 120

typedef struct {
    uint64_t addr;
    uint64_t lastRaw;
    uint8_t  valType;
    uint8_t  pad[7];
} CheatHit;

typedef struct {
    uint64_t addr;
    uint64_t rawVal;
    uint8_t  valType;
    uint8_t  active;
    uint8_t  pad[6];
} FreezeEntry;

typedef struct {
    DWORD pid;
    char  name[128];
} ProcInfo;

static DWORD       g_selfPid = 0;
static DWORD       g_targetPid = 0;
static char        g_targetProcName[128] = "";
static char        g_ipcToken[64] = "";
static char        g_expectedExeName[128] = "";
static CheatHit   *g_hits = NULL;
static size_t      g_hitCount = 0;
static size_t      g_hitCap = 0;
static BOOL        g_scanTruncated = FALSE;
static FreezeEntry g_freezes[MAX_FREEZE_ENTRIES];
static uint8_t    *g_scanChunk = NULL;
static DWORD       g_imeInjectCount = 0;
static char        g_lastImeInfo[96] = "none";

typedef struct {
    BOOL  found;
    DWORD bestPid;
    HWND  bestHwnd;
    LONG  bestArea;
} GameWindowProbe;

/* ---------------- Wide String Utilities ---------------- */

static BOOL wstr_eq_i(const WCHAR *a, const WCHAR *b) {
    while (*a && *b) {
        WCHAR ca = *a++;
        WCHAR cb = *b++;
        if (ca >= L'A' && ca <= L'Z') ca = (WCHAR)(ca - L'A' + L'a');
        if (cb >= L'A' && cb <= L'Z') cb = (WCHAR)(cb - L'A' + L'a');
        if (ca != cb) return FALSE;
    }
    return *a == 0 && *b == 0;
}

static BOOL cstr_eq_i(const char *a, const char *b) {
    while (*a && *b) {
        char ca = *a++;
        char cb = *b++;
        if (ca >= 'A' && ca <= 'Z') ca = (char)(ca - 'A' + 'a');
        if (cb >= 'A' && cb <= 'Z') cb = (char)(cb - 'A' + 'a');
        if (ca != cb) return FALSE;
    }
    return *a == 0 && *b == 0;
}

static size_t wslen(const WCHAR *s) {
    size_t n = 0;
    while (s[n]) n++;
    return n;
}

static void wscpy_s_simple(WCHAR *dst, size_t dstCap, const WCHAR *src) {
    if (dstCap == 0) return;
    size_t i = 0;
    while (i + 1 < dstCap && src[i]) {
        dst[i] = src[i];
        i++;
    }
    dst[i] = L'\0';
}

static void wscat_s_simple(WCHAR *dst, size_t dstCap, const WCHAR *src) {
    size_t len = wslen(dst);
    if (len >= dstCap) return;
    wscpy_s_simple(dst + len, dstCap - len, src);
}

static int wscmp_simple(const WCHAR *a, const WCHAR *b) {
    while (*a && (*a == *b)) {
        a++;
        b++;
    }
    return (int)(*a) - (int)(*b);
}

static void wstr_to_utf8(const WCHAR *ws, char *out, int outCap) {
    if (outCap <= 0) return;
    out[0] = '\0';
    if (!ws || !ws[0]) return;
    int n = WideCharToMultiByte(CP_UTF8, 0, ws, -1, out, outCap, NULL, NULL);
    if (n <= 0) {
        out[0] = '\0';
    }
    out[outCap - 1] = '\0';
}

static BOOL is_system_process_name(const char *name) {
    if (!name || !name[0]) return TRUE;
    static const char *const kSys[] = {
        "explorer.exe", "cmd.exe", "conhost.exe", "services.exe",
        "winedevice.exe", "plugplay.exe", "svchost.exe", "rpcss.exe",
        "wineboot.exe", "winemenubuilder.exe", "tabtip.exe", "start.exe",
        "regedit.exe", "reg.exe", "kora_ime_bridge.exe", "kora_ime_bridge64.exe",
        "rundll32.exe", "msiexec.exe", "spoolsv.exe", "wscript.exe"
    };
    for (size_t i = 0; i < sizeof(kSys) / sizeof(kSys[0]); i++) {
        if (cstr_eq_i(name, kSys[i])) return TRUE;
    }
    return FALSE;
}

static BOOL CALLBACK enum_game_windows_proc(HWND hwnd, LPARAM lParam) {
    GameWindowProbe *probe = (GameWindowProbe *)lParam;
    if (!IsWindowVisible(hwnd)) return TRUE;
    if (GetWindow(hwnd, GW_OWNER) != NULL) return TRUE;

    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid == 0 || pid == g_selfPid) return TRUE;

    RECT rc;
    if (!GetWindowRect(hwnd, &rc)) return TRUE;
    LONG w = rc.right - rc.left;
    LONG h = rc.bottom - rc.top;
    if (w < 64 || h < 64) return TRUE;

    WCHAR cls[64];
    int len = GetClassNameW(hwnd, cls, 64);
    if (len > 0) {
        if (wstr_eq_i(cls, L"#32769") ||
            wstr_eq_i(cls, L"Desktop") ||
            wstr_eq_i(cls, L"Progman") ||
            wstr_eq_i(cls, L"Shell_TrayWnd") ||
            wstr_eq_i(cls, L"WorkerW") ||
            wstr_eq_i(cls, L"ConsoleWindowClass") ||
            wstr_eq_i(cls, L"tooltips_class32")) {
            return TRUE;
        }
    }

    probe->found = TRUE;
    LONG area = (w > 4096 ? 4096 : w) * (h > 4096 ? 4096 : h);
    if (area > probe->bestArea) {
        probe->bestArea = area;
        probe->bestPid = pid;
        probe->bestHwnd = hwnd;
    }
    return TRUE;
}

static BOOL has_visible_game_window(DWORD *outBestPid, HWND *outBestHwnd) {
    GameWindowProbe probe;
    probe.found = FALSE;
    probe.bestPid = 0;
    probe.bestHwnd = NULL;
    probe.bestArea = 0;
    EnumWindows(enum_game_windows_proc, (LPARAM)&probe);
    if (outBestPid) *outBestPid = probe.bestPid;
    if (outBestHwnd) *outBestHwnd = probe.bestHwnd;
    return probe.found;
}

static HWND normalize_root_hwnd(HWND hwnd) {
    if (!hwnd) return NULL;
    HWND root = GetAncestor(hwnd, GA_ROOT);
    return root ? root : hwnd;
}

static BOOL is_desktop_or_shell_hwnd(HWND hwnd) {
    hwnd = normalize_root_hwnd(hwnd);
    if (!hwnd || !IsWindow(hwnd)) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    if (pid == 0 || pid == g_selfPid) return TRUE;
    WCHAR cls[64];
    int len = GetClassNameW(hwnd, cls, 64);
    if (len > 0) {
        if (wstr_eq_i(cls, L"#32769") ||
            wstr_eq_i(cls, L"Desktop") ||
            wstr_eq_i(cls, L"Progman") ||
            wstr_eq_i(cls, L"Shell_TrayWnd") ||
            wstr_eq_i(cls, L"WorkerW") ||
            wstr_eq_i(cls, L"ConsoleWindowClass") ||
            wstr_eq_i(cls, L"tooltips_class32")) {
            return TRUE;
        }
    }
    return FALSE;
}

/* ============================================================================
 * PART 1: KOREAN / UNICODE IME INPUT INJECTION
 * ========================================================================== */

static void send_vk_tap(WORD vk, DWORD holdMs) {
    WORD sc = (WORD)MapVirtualKeyW(vk, MAPVK_VK_TO_VSC);
    INPUT inDown;
    INPUT inUp;
    ZeroMemory(&inDown, sizeof(inDown));
    ZeroMemory(&inUp, sizeof(inUp));

    inDown.type = INPUT_KEYBOARD;
    inDown.ki.wVk = vk;
    inDown.ki.wScan = sc;
    inDown.ki.dwFlags = 0;

    inUp.type = INPUT_KEYBOARD;
    inUp.ki.wVk = vk;
    inUp.ki.wScan = sc;
    inUp.ki.dwFlags = KEYEVENTF_KEYUP;

    SendInput(1, &inDown, sizeof(INPUT));
    if (holdMs > 0) Sleep(holdMs);
    SendInput(1, &inUp, sizeof(INPUT));
}

static void send_ctrl_combo(WORD vkKey) {
    WORD scCtrl = (WORD)MapVirtualKeyW(VK_LCONTROL, MAPVK_VK_TO_VSC);
    if (scCtrl == 0) scCtrl = 0x1D;
    WORD scKey = (WORD)MapVirtualKeyW(vkKey, MAPVK_VK_TO_VSC);
    INPUT seq[4];
    ZeroMemory(seq, sizeof(seq));

    seq[0].type = INPUT_KEYBOARD;
    seq[0].ki.wVk = VK_LCONTROL;
    seq[0].ki.wScan = scCtrl;
    seq[0].ki.dwFlags = 0;

    seq[1].type = INPUT_KEYBOARD;
    seq[1].ki.wVk = vkKey;
    seq[1].ki.wScan = scKey;
    seq[1].ki.dwFlags = 0;

    seq[2].type = INPUT_KEYBOARD;
    seq[2].ki.wVk = vkKey;
    seq[2].ki.wScan = scKey;
    seq[2].ki.dwFlags = KEYEVENTF_KEYUP;

    seq[3].type = INPUT_KEYBOARD;
    seq[3].ki.wVk = VK_LCONTROL;
    seq[3].ki.wScan = scCtrl;
    seq[3].ki.dwFlags = KEYEVENTF_KEYUP;

    SendInput(1, &seq[0], sizeof(INPUT));
    Sleep(18);
    SendInput(1, &seq[1], sizeof(INPUT));
    Sleep(22);
    SendInput(1, &seq[2], sizeof(INPUT));
    Sleep(14);
    SendInput(1, &seq[3], sizeof(INPUT));
}

static void send_unicode_via_sendinput(const WCHAR *text, size_t count) {
    for (size_t i = 0; i < count; i++) {
        WCHAR ch = text[i];
        if (ch == L'\r') continue;
        if (ch == L'\n') {
            send_vk_tap(VK_RETURN, 12);
            Sleep(12);
            continue;
        }
        INPUT pair[2];
        ZeroMemory(pair, sizeof(pair));

        pair[0].type = INPUT_KEYBOARD;
        pair[0].ki.wVk = 0;
        pair[0].ki.wScan = ch;
        pair[0].ki.dwFlags = KEYEVENTF_UNICODE;

        pair[1].type = INPUT_KEYBOARD;
        pair[1].ki.wVk = 0;
        pair[1].ki.wScan = ch;
        pair[1].ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

        SendInput(1, &pair[0], sizeof(INPUT));
        Sleep(2);
        SendInput(1, &pair[1], sizeof(INPUT));
        Sleep(8);
    }
}

static BOOL set_wine_clipboard_unicode(const WCHAR *text, size_t count) {
    SIZE_T bytes = (count + 1) * sizeof(WCHAR);
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, bytes);
    if (!hMem) return FALSE;

    WCHAR *dst = (WCHAR *)GlobalLock(hMem);
    if (!dst) {
        GlobalFree(hMem);
        return FALSE;
    }
    if (count > 0) {
        CopyMemory(dst, text, count * sizeof(WCHAR));
    }
    dst[count] = L'\0';
    GlobalUnlock(hMem);

    BOOL opened = FALSE;
    for (int attempt = 0; attempt < 6; attempt++) {
        if (OpenClipboard(NULL)) {
            opened = TRUE;
            break;
        }
        Sleep(15);
    }
    if (!opened) {
        GlobalFree(hMem);
        return FALSE;
    }

    EmptyClipboard();
    if (!SetClipboardData(CF_UNICODETEXT, hMem)) {
        CloseClipboard();
        GlobalFree(hMem);
        return FALSE;
    }
    CloseClipboard();
    return TRUE;
}

static HWND resolve_focus_window(void) {
    HWND fg = normalize_root_hwnd(GetForegroundWindow());
    if (fg && !is_desktop_or_shell_hwnd(fg)) {
        DWORD tid = GetWindowThreadProcessId(fg, NULL);
        if (tid != 0) {
            GUITHREADINFO gti;
            ZeroMemory(&gti, sizeof(gti));
            gti.cbSize = sizeof(GUITHREADINFO);
            if (GetGUIThreadInfo(tid, &gti) && gti.hwndFocus != NULL && !is_desktop_or_shell_hwnd(gti.hwndFocus)) {
                return gti.hwndFocus;
            }
        }
        return fg;
    }
    HWND gameHwnd = NULL;
    if (has_visible_game_window(NULL, &gameHwnd) && gameHwnd != NULL) {
        return gameHwnd;
    }
    return fg;
}

static void post_vk_and_char(HWND target, WORD vk, WCHAR ch, LPARAM scDown, LPARAM scUp) {
    if (!target) {
        send_vk_tap(vk, 14);
        return;
    }
    PostMessageW(target, WM_KEYDOWN, (WPARAM)vk, scDown);
    if (ch != 0) {
        PostMessageW(target, WM_CHAR, (WPARAM)ch, scDown);
    }
    Sleep(12);
    PostMessageW(target, WM_KEYUP, (WPARAM)vk, scUp);
}

static void send_unicode_via_wm_char(HWND target, const WCHAR *text, size_t count) {
    if (!target) {
        send_unicode_via_sendinput(text, count);
        return;
    }
    for (size_t i = 0; i < count; i++) {
        WCHAR ch = text[i];
        if (ch == L'\r') continue;
        if (ch == L'\n') {
            post_vk_and_char(target, VK_RETURN, L'\r', 0x001C0001, (LPARAM)0xC01C0001u);
            Sleep(14);
            continue;
        }
        PostMessageW(target, WM_CHAR, (WPARAM)ch, 1);
        Sleep(8);
    }
}

static void inject_ime_payload(const uint8_t *buf, DWORD size) {
    if (size < 8) return;
    size_t headerLen = 8;
    BOOL isV2 = (buf[0] == KORA_MAGIC_0 &&
                 buf[1] == KORA_MAGIC_1 &&
                 buf[2] == KORA_MAGIC_2 &&
                 buf[3] == '2');
    BOOL isV1 = (buf[0] == KORA_MAGIC_0 &&
                 buf[1] == KORA_MAGIC_1 &&
                 buf[2] == KORA_MAGIC_2 &&
                 buf[3] == KORA_MAGIC_3);
    if (!isV1 && !isV2) {
        return;
    }
    if (g_ipcToken[0] != '\0') {
        size_t tokLen = strlen(g_ipcToken);
        if (!isV2 || size < (DWORD)(8 + tokLen)) {
            return;
        }
        if (memcmp(buf + 8, g_ipcToken, tokLen) != 0) {
            return;
        }
        headerLen = 8 + tokLen;
    } else if (isV2) {
        if (size < 40) return;
        headerLen = 40;
    }

    uint8_t mode = buf[4];
    uint8_t flags = buf[5];
    uint8_t bsCount = buf[6];
    uint8_t delayMs = buf[7];

    if (delayMs > 0) {
        Sleep((DWORD)delayMs);
    }

    HWND target = resolve_focus_window();
    HWND rootTarget = normalize_root_hwnd(target);
    if (rootTarget && normalize_root_hwnd(GetForegroundWindow()) != rootTarget) {
        SetForegroundWindow(rootTarget);
        Sleep(25);
    }

    if (flags & KORA_FLAG_SELECT_ALL) {
        send_ctrl_combo('A');
        Sleep(25);
    }

    for (unsigned int i = 0; i < (unsigned int)bsCount; i++) {
        if (mode == KORA_MODE_WM_CHAR_POST && target) {
            post_vk_and_char(target, VK_BACK, 0x0008, 0x000E0001, (LPARAM)0xC00E0001u);
        } else {
            send_vk_tap(VK_BACK, 10);
        }
        Sleep(12);
    }

    size_t textBytes = (size_t)(size - headerLen);
    size_t charCount = textBytes / sizeof(WCHAR);
    const WCHAR *text = (const WCHAR *)(buf + headerLen);

    if (charCount > 0) {
        if (mode == KORA_MODE_CLIPBOARD_PASTE) {
            if (set_wine_clipboard_unicode(text, charCount)) {
                Sleep(30);
                send_ctrl_combo('V');
                Sleep(35);
            } else {
                send_unicode_via_wm_char(target, text, charCount);
            }
        } else if (mode == KORA_MODE_WM_CHAR_POST) {
            send_unicode_via_wm_char(target, text, charCount);
        } else {
            send_unicode_via_sendinput(text, charCount);
        }
    }

    if (flags & KORA_FLAG_SEND_ENTER) {
        Sleep(40);
        if (mode == KORA_MODE_WM_CHAR_POST && target) {
            post_vk_and_char(target, VK_RETURN, L'\r', 0x001C0001, (LPARAM)0xC01C0001u);
        } else {
            send_vk_tap(VK_RETURN, 16);
        }
    }

    g_imeInjectCount++;
    snprintf(
        g_lastImeInfo,
        sizeof(g_lastImeInfo),
        "#%lu m=%u ch=%lu hwnd=%llX",
        (unsigned long)g_imeInjectCount,
        (unsigned int)mode,
        (unsigned long)charCount,
        (unsigned long long)(uintptr_t)target
    );
}

static BOOL process_next_ime_message(const WCHAR *imeDir, uint8_t *scratchBuf) {
    WCHAR pattern[MAX_PATH];
    wscpy_s_simple(pattern, MAX_PATH, imeDir);
    wscat_s_simple(pattern, MAX_PATH, L"\\msg_*.bin");

    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pattern, &fd);
    if (hFind == INVALID_HANDLE_VALUE) {
        return FALSE;
    }

    WCHAR oldestName[MAX_PATH];
    oldestName[0] = L'\0';
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        if (oldestName[0] == L'\0' || wscmp_simple(fd.cFileName, oldestName) < 0) {
            wscpy_s_simple(oldestName, MAX_PATH, fd.cFileName);
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);

    if (oldestName[0] == L'\0') {
        return FALSE;
    }

    WCHAR fullPath[MAX_PATH];
    wscpy_s_simple(fullPath, MAX_PATH, imeDir);
    wscat_s_simple(fullPath, MAX_PATH, L"\\");
    wscat_s_simple(fullPath, MAX_PATH, oldestName);

    HANDLE hFile = CreateFileW(
        fullPath,
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        NULL,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        NULL
    );
    if (hFile == INVALID_HANDLE_VALUE) {
        return FALSE;
    }

    DWORD readBytes = 0;
    BOOL ok = ReadFile(hFile, scratchBuf, MAX_PAYLOAD_BYTES, &readBytes, NULL);
    CloseHandle(hFile);
    DeleteFileW(fullPath);

    if (ok && readBytes >= 8) {
        inject_ime_payload(scratchBuf, readBytes);
        return TRUE;
    }
    return FALSE;
}

/* ============================================================================
 * PART 2: REALTIME WIN32 MEMORY SCANNER & FREEZER
 * ========================================================================== */

static size_t val_type_size(uint8_t valType) {
    switch (valType) {
        case VAL_I16: return 2;
        case VAL_I32:
        case VAL_F32: return 4;
        case VAL_F64:
        case VAL_I64: return 8;
        default:      return 4;
    }
}

static const char *val_type_code(uint8_t valType) {
    switch (valType) {
        case VAL_I32: return "i32";
        case VAL_F32: return "f32";
        case VAL_F64: return "f64";
        case VAL_I64: return "i64";
        case VAL_I16: return "i16";
        default:      return "i32";
    }
}

static uint8_t parse_val_type(const char *s) {
    if (!s || !s[0]) return VAL_AUTO;
    if (cstr_eq_i(s, "i32")) return VAL_I32;
    if (cstr_eq_i(s, "f32")) return VAL_F32;
    if (cstr_eq_i(s, "f64")) return VAL_F64;
    if (cstr_eq_i(s, "i64")) return VAL_I64;
    if (cstr_eq_i(s, "i16")) return VAL_I16;
    return VAL_AUTO;
}

static uint8_t parse_scan_op(const char *s) {
    if (!s || !s[0]) return OP_EQ;
    if (cstr_eq_i(s, "inc"))   return OP_INC;
    if (cstr_eq_i(s, "dec"))   return OP_DEC;
    if (cstr_eq_i(s, "chg"))   return OP_CHG;
    if (cstr_eq_i(s, "unchg")) return OP_UNCHG;
    return OP_EQ;
}

static double raw_to_double(uint64_t raw, uint8_t valType) {
    switch (valType) {
        case VAL_I16: {
            int16_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return (double)v;
        }
        case VAL_I32: {
            int32_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return (double)v;
        }
        case VAL_F32: {
            float v = 0.0f;
            memcpy(&v, &raw, sizeof(v));
            return (double)v;
        }
        case VAL_F64: {
            double v = 0.0;
            memcpy(&v, &raw, sizeof(v));
            return v;
        }
        case VAL_I64: {
            int64_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return (double)v;
        }
        default:
            return 0.0;
    }
}

static uint64_t values_to_raw(double d, int64_t iv, BOOL hasFrac, uint8_t valType) {
    uint64_t raw = 0;
    switch (valType) {
        case VAL_I16: {
            int16_t v = hasFrac ? (int16_t)llround(d) : (int16_t)iv;
            memcpy(&raw, &v, sizeof(v));
            break;
        }
        case VAL_I32: {
            int32_t v = hasFrac ? (int32_t)llround(d) : (int32_t)iv;
            memcpy(&raw, &v, sizeof(v));
            break;
        }
        case VAL_F32: {
            float v = (float)d;
            memcpy(&raw, &v, sizeof(v));
            break;
        }
        case VAL_F64: {
            double v = d;
            memcpy(&raw, &v, sizeof(v));
            break;
        }
        case VAL_I64: {
            int64_t v = hasFrac ? (int64_t)llround(d) : iv;
            memcpy(&raw, &v, sizeof(v));
            break;
        }
        default:
            break;
    }
    return raw;
}

static void format_raw_value(uint64_t raw, uint8_t valType, char *out, size_t cap) {
    switch (valType) {
        case VAL_I16: {
            int16_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            snprintf(out, cap, "%d", (int)v);
            break;
        }
        case VAL_I32: {
            int32_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            snprintf(out, cap, "%d", (int)v);
            break;
        }
        case VAL_I64: {
            int64_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            snprintf(out, cap, "%lld", (long long)v);
            break;
        }
        case VAL_F32: {
            float v = 0.0f;
            memcpy(&v, &raw, sizeof(v));
            if (!isfinite(v)) snprintf(out, cap, "NaN");
            else snprintf(out, cap, "%.3g", (double)v);
            break;
        }
        case VAL_F64: {
            double v = 0.0;
            memcpy(&v, &raw, sizeof(v));
            if (!isfinite(v)) snprintf(out, cap, "NaN");
            else snprintf(out, cap, "%.6g", v);
            break;
        }
        default:
            snprintf(out, cap, "0");
            break;
    }
}

static BOOL raw_matches_exact(uint64_t raw, uint8_t valType, double targetVal, int64_t targetInt, BOOL hasFraction) {
    switch (valType) {
        case VAL_I16: {
            if (hasFraction || targetInt < -32768 || targetInt > 32767) return FALSE;
            int16_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return (int64_t)v == targetInt;
        }
        case VAL_I32: {
            if (hasFraction || targetInt < -2147483648LL || targetInt > 2147483647LL) return FALSE;
            int32_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return (int64_t)v == targetInt;
        }
        case VAL_I64: {
            if (hasFraction) return FALSE;
            int64_t v = 0;
            memcpy(&v, &raw, sizeof(v));
            return v == targetInt;
        }
        case VAL_F32: {
            float v = 0.0f;
            memcpy(&v, &raw, sizeof(v));
            if (!isfinite(v)) return FALSE;
            double tol = hasFraction ? 0.01 : 0.05;
            return fabs((double)v - targetVal) <= tol;
        }
        case VAL_F64: {
            double v = 0.0;
            memcpy(&v, &raw, sizeof(v));
            if (!isfinite(v)) return FALSE;
            double tol = hasFraction ? 0.01 : 0.05;
            return fabs(v - targetVal) <= tol;
        }
        default:
            return FALSE;
    }
}

static BOOL ensure_hit_capacity(size_t needed) {
    if (needed <= g_hitCap) return TRUE;
    size_t newCap = g_hitCap ? g_hitCap * 2 : 4096;
    while (newCap < needed) newCap *= 2;
    if (newCap > MAX_SCAN_HITS) newCap = MAX_SCAN_HITS;
    if (needed > newCap) return FALSE;
    CheatHit *p = g_hits
        ? (CheatHit *)HeapReAlloc(GetProcessHeap(), 0, g_hits, newCap * sizeof(CheatHit))
        : (CheatHit *)HeapAlloc(GetProcessHeap(), 0, newCap * sizeof(CheatHit));
    if (!p) return FALSE;
    g_hits = p;
    g_hitCap = newCap;
    return TRUE;
}

static BOOL append_hit(uint64_t addr, uint64_t raw, uint8_t valType) {
    if (g_hitCount >= MAX_SCAN_HITS) {
        g_scanTruncated = TRUE;
        return FALSE;
    }
    if (g_hitCount >= g_hitCap) {
        if (!ensure_hit_capacity(g_hitCount + 1)) {
            g_scanTruncated = TRUE;
            return FALSE;
        }
    }
    g_hits[g_hitCount].addr = addr;
    g_hits[g_hitCount].lastRaw = raw;
    g_hits[g_hitCount].valType = valType;
    g_hitCount++;
    return TRUE;
}

static size_t list_game_processes(ProcInfo *outList, size_t maxCount) {
    size_t count = 0;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return 0;

    PROCESSENTRY32W pe;
    ZeroMemory(&pe, sizeof(pe));
    pe.dwSize = sizeof(pe);

    if (Process32FirstW(snap, &pe)) {
        do {
            if (pe.th32ProcessID == 0 || pe.th32ProcessID == g_selfPid) continue;
            char nameUtf8[128];
            wstr_to_utf8(pe.szExeFile, nameUtf8, sizeof(nameUtf8));
            if (is_system_process_name(nameUtf8)) continue;
            if (count < maxCount) {
                outList[count].pid = pe.th32ProcessID;
                snprintf(outList[count].name, sizeof(outList[count].name), "%s", nameUtf8);
                count++;
            }
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return count;
}

static BOOL lookup_process_name(DWORD pid, char *outName, size_t cap) {
    outName[0] = '\0';
    if (pid == 0) return FALSE;
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return FALSE;

    PROCESSENTRY32W pe;
    ZeroMemory(&pe, sizeof(pe));
    pe.dwSize = sizeof(pe);
    BOOL found = FALSE;
    if (Process32FirstW(snap, &pe)) {
        do {
            if (pe.th32ProcessID == pid) {
                wstr_to_utf8(pe.szExeFile, outName, (int)cap);
                found = TRUE;
                break;
            }
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
    return found;
}

static BOOL is_pid_alive(DWORD pid) {
    if (pid == 0) return FALSE;
    HANDLE h = OpenProcess(PROCESS_QUERY_INFORMATION, FALSE, pid);
    if (!h) return FALSE;
    DWORD code = 0;
    BOOL ok = GetExitCodeProcess(h, &code) && (code == STILL_ACTIVE);
    CloseHandle(h);
    return ok;
}

static BOOL is_allowed_cheat_pid(DWORD pid) {
    if (pid == 0 || pid == g_selfPid) return FALSE;
    char name[128];
    if (!lookup_process_name(pid, name, sizeof(name))) return FALSE;
    if (is_system_process_name(name)) return FALSE;
    return TRUE;
}

static DWORD resolve_target_process(DWORD requestedPid) {
    if (requestedPid != 0 && is_pid_alive(requestedPid) && is_allowed_cheat_pid(requestedPid)) {
        if (requestedPid != g_targetPid) {
            g_targetPid = requestedPid;
            g_hitCount = 0;
            g_scanTruncated = FALSE;
            ZeroMemory(g_freezes, sizeof(g_freezes));
        }
        lookup_process_name(g_targetPid, g_targetProcName, sizeof(g_targetProcName));
        return g_targetPid;
    }

    if (g_targetPid != 0 && is_pid_alive(g_targetPid) && is_allowed_cheat_pid(g_targetPid)) {
        if (!g_targetProcName[0]) {
            lookup_process_name(g_targetPid, g_targetProcName, sizeof(g_targetProcName));
        }
        return g_targetPid;
    }

    /* Reset stale state from exited game */
    g_targetPid = 0;
    g_targetProcName[0] = '\0';
    g_hitCount = 0;
    g_scanTruncated = FALSE;
    ZeroMemory(g_freezes, sizeof(g_freezes));

    /* 0. Prefer launched game executable name if specified */
    if (g_expectedExeName[0]) {
        ProcInfo list[MAX_PROC_LIST];
        size_t n = list_game_processes(list, MAX_PROC_LIST);
        for (size_t i = 0; i < n; i++) {
            if (cstr_eq_i(list[i].name, g_expectedExeName)) {
                g_targetPid = list[i].pid;
                snprintf(g_targetProcName, sizeof(g_targetProcName), "%s", list[i].name);
                return g_targetPid;
            }
        }
    }

    /* 1. Try foreground window PID */
    HWND fg = normalize_root_hwnd(GetForegroundWindow());
    if (fg) {
        DWORD fgPid = 0;
        GetWindowThreadProcessId(fg, &fgPid);
        if (fgPid != 0 && fgPid != g_selfPid) {
            char name[128];
            if (lookup_process_name(fgPid, name, sizeof(name)) && !is_system_process_name(name)) {
                g_targetPid = fgPid;
                snprintf(g_targetProcName, sizeof(g_targetProcName), "%s", name);
                return g_targetPid;
            }
        }
    }

    /* 2. Try largest visible top-level window PID */
    DWORD winPid = 0;
    if (has_visible_game_window(&winPid, NULL) && winPid != 0) {
        char name[128];
        if (lookup_process_name(winPid, name, sizeof(name)) && !is_system_process_name(name)) {
            g_targetPid = winPid;
            snprintf(g_targetProcName, sizeof(g_targetProcName), "%s", name);
            return g_targetPid;
        }
    }

    /* 3. Fallback: first non-system process in snapshot */
    ProcInfo list[MAX_PROC_LIST];
    size_t n = list_game_processes(list, MAX_PROC_LIST);
    if (n > 0) {
        g_targetPid = list[0].pid;
        snprintf(g_targetProcName, sizeof(g_targetProcName), "%s", list[0].name);
        return g_targetPid;
    }
    return 0;
}

static BOOL is_scannable_protect(DWORD prot) {
    if (prot & (PAGE_GUARD | PAGE_NOACCESS)) return FALSE;
    DWORD base = prot & 0xFF;
    return base == PAGE_READWRITE ||
           base == PAGE_EXECUTE_READWRITE ||
           base == PAGE_WRITECOPY ||
           base == PAGE_EXECUTE_WRITECOPY;
}

static BOOL read_typed_value(HANDLE hProc, uint64_t addr, uint8_t valType, uint64_t *outRaw) {
    SIZE_T sz = val_type_size(valType);
    uint64_t tmp = 0;
    SIZE_T got = 0;
    if (!ReadProcessMemory(hProc, (LPCVOID)(uintptr_t)addr, &tmp, sz, &got) || got != sz) {
        return FALSE;
    }
    *outRaw = tmp;
    return TRUE;
}

static BOOL write_typed_value(HANDLE hProc, uint64_t addr, uint8_t valType, uint64_t raw) {
    SIZE_T sz = val_type_size(valType);
    SIZE_T written = 0;
    if (WriteProcessMemory(hProc, (LPVOID)(uintptr_t)addr, &raw, sz, &written) && written == sz) {
        return TRUE;
    }
    MEMORY_BASIC_INFORMATION qmbi;
    DWORD newProt = PAGE_READWRITE;
    if (VirtualQueryEx(hProc, (LPCVOID)(uintptr_t)addr, &qmbi, sizeof(qmbi)) != 0) {
        DWORD baseProt = qmbi.Protect & 0xFF;
        if (baseProt == PAGE_EXECUTE || baseProt == PAGE_EXECUTE_READ ||
            baseProt == PAGE_EXECUTE_READWRITE || baseProt == PAGE_EXECUTE_WRITECOPY) {
            newProt = PAGE_EXECUTE_READWRITE;
        }
    }
    DWORD oldProt = 0;
    if (VirtualProtectEx(hProc, (LPVOID)(uintptr_t)addr, sz, newProt, &oldProt)) {
        BOOL ok = WriteProcessMemory(hProc, (LPVOID)(uintptr_t)addr, &raw, sz, &written) && written == sz;
        DWORD restoreDummy = 0;
        VirtualProtectEx(hProc, (LPVOID)(uintptr_t)addr, sz, oldProt, &restoreDummy);
        return ok;
    }
    return FALSE;
}

static BOOL parse_user_number(const char *str, double *outDouble, int64_t *outInt, BOOL *outHasFrac) {
    if (!str || !str[0]) return FALSE;
    char *endPtr = NULL;
    double d = strtod(str, &endPtr);
    if (endPtr == str || !isfinite(d)) return FALSE;
    BOOL hasFrac = (strchr(str, '.') != NULL) || (fabs(d - (double)llround(d)) > 1e-6);
    *outDouble = d;
    *outInt = hasFrac ? (int64_t)llround(d) : strtoll(str, NULL, 10);
    *outHasFrac = hasFrac;
    return TRUE;
}

static BOOL perform_first_scan(DWORD pid, uint8_t scanType, const char *valStr, char *outMsg, size_t msgCap) {
    double targetVal = 0.0;
    int64_t targetInt = 0;
    BOOL hasFrac = FALSE;
    if (!parse_user_number(valStr, &targetVal, &targetInt, &hasFrac)) {
        snprintf(outMsg, msgCap, "유효한 숫자를 입력해 주세요");
        return FALSE;
    }

    HANDLE hProc = OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, FALSE, pid);
    if (!hProc) {
        snprintf(outMsg, msgCap, "게임 프로세스 열기 실패 (PID %lu)", (unsigned long)pid);
        return FALSE;
    }

    if (!g_scanChunk) {
        g_scanChunk = (uint8_t *)HeapAlloc(GetProcessHeap(), 0, SCAN_CHUNK_BYTES);
        if (!g_scanChunk) {
            CloseHandle(hProc);
            snprintf(outMsg, msgCap, "스캔 버퍼 할당 실패");
            return FALSE;
        }
    }

    g_hitCount = 0;
    g_scanTruncated = FALSE;

    BOOL checkI32 = (scanType == VAL_I32 || scanType == VAL_AUTO) && !hasFrac;
    BOOL checkF32 = (scanType == VAL_F32) || (scanType == VAL_AUTO);
    BOOL checkF64 = (scanType == VAL_F64) || (scanType == VAL_AUTO);
    BOOL checkI64 = (scanType == VAL_I64) && !hasFrac;
    BOOL checkI16 = (scanType == VAL_I16) && !hasFrac;

    if (checkI32 && (targetInt < -2147483648LL || targetInt > 2147483647LL)) checkI32 = FALSE;
    if (checkI16 && (hasFrac || targetInt < -32768 || targetInt > 32767)) checkI16 = FALSE;

    int32_t targetI32 = (int32_t)targetInt;
    int16_t targetI16 = (int16_t)targetInt;
    double floatTol = hasFrac ? 0.01 : 0.05;

    SYSTEM_INFO si;
    GetSystemInfo(&si);
    uintptr_t curAddr = (uintptr_t)si.lpMinimumApplicationAddress;
    uintptr_t maxAddr = (uintptr_t)si.lpMaximumApplicationAddress;

    MEMORY_BASIC_INFORMATION mbi;
    while (curAddr < maxAddr && !g_scanTruncated) {
        if (VirtualQueryEx(hProc, (LPCVOID)curAddr, &mbi, sizeof(mbi)) == 0) {
            break;
        }
        uintptr_t regionBase = (uintptr_t)mbi.BaseAddress;
        SIZE_T regionSize = mbi.RegionSize;
        if (regionSize == 0) break;
        uintptr_t nextAddr = regionBase + regionSize;
        if (nextAddr <= curAddr) break;
        curAddr = nextAddr;

        if (mbi.State != MEM_COMMIT) continue;
        if (!is_scannable_protect(mbi.Protect)) continue;
        if (regionSize > MAX_REGION_BYTES) continue;
        if (mbi.Type == MEM_MAPPED && regionSize > (32ULL * 1024ULL * 1024ULL)) continue;

        SIZE_T offset = 0;
        BOOL isOverlapTail = FALSE;
        while (offset < regionSize && !g_scanTruncated) {
            SIZE_T toRead = regionSize - offset;
            if (toRead > SCAN_CHUNK_BYTES) toRead = SCAN_CHUNK_BYTES;
            SIZE_T got = 0;
            SIZE_T advance = toRead;
            BOOL nextOverlapTail = FALSE;
            if (ReadProcessMemory(hProc, (LPCVOID)(regionBase + offset), g_scanChunk, toRead, &got) && got >= 2) {
                if (checkI16) {
                    for (SIZE_T i = 0; i + 2 <= got; i += 2) {
                        int16_t v;
                        memcpy(&v, g_scanChunk + i, 2);
                        if (v == targetI16) {
                            uint64_t raw = 0;
                            memcpy(&raw, &v, 2);
                            if (!append_hit((uint64_t)(regionBase + offset + i), raw, VAL_I16)) break;
                        }
                    }
                } else {
                    for (SIZE_T i = 0; i + 4 <= got; i += 4) {
                        if (!(isOverlapTail && i == 0)) {
                            if (checkI32) {
                                int32_t v;
                                memcpy(&v, g_scanChunk + i, 4);
                                if (v == targetI32) {
                                    uint64_t raw = 0;
                                    memcpy(&raw, &v, 4);
                                    if (!append_hit((uint64_t)(regionBase + offset + i), raw, VAL_I32)) break;
                                }
                            }
                            if (checkF32) {
                                float vf;
                                memcpy(&vf, g_scanChunk + i, 4);
                                if (isfinite(vf) && fabs((double)vf - targetVal) <= floatTol) {
                                    uint64_t raw = 0;
                                    memcpy(&raw, &vf, 4);
                                    if (!append_hit((uint64_t)(regionBase + offset + i), raw, VAL_F32)) break;
                                }
                            }
                        }
                        if (i + 8 <= got) {
                            if (checkF64) {
                                double vd;
                                memcpy(&vd, g_scanChunk + i, 8);
                                if (isfinite(vd) && fabs(vd - targetVal) <= floatTol) {
                                    uint64_t raw = 0;
                                    memcpy(&raw, &vd, 8);
                                    if (!append_hit((uint64_t)(regionBase + offset + i), raw, VAL_F64)) break;
                                }
                            }
                            if (checkI64) {
                                int64_t v64;
                                memcpy(&v64, g_scanChunk + i, 8);
                                if (v64 == targetInt) {
                                    uint64_t raw = 0;
                                    memcpy(&raw, &v64, 8);
                                    if (!append_hit((uint64_t)(regionBase + offset + i), raw, VAL_I64)) break;
                                }
                            }
                        }
                    }
                    if ((checkF64 || checkI64) && got >= 8 && (offset + got) < regionSize) {
                        SIZE_T aligned = got - (got % 4);
                        if (aligned >= 8) {
                            advance = aligned - 4;
                            nextOverlapTail = TRUE;
                        }
                    }
                }
            }
            if (advance == 0) advance = toRead;
            isOverlapTail = nextOverlapTail;
            offset += advance;
        }
    }

    CloseHandle(hProc);
    if (g_scanTruncated) {
        snprintf(outMsg, msgCap, "결과 %lu+개 (상한 도달 · 값 변경 후 재검색)", (unsigned long)g_hitCount);
    } else {
        snprintf(outMsg, msgCap, "1차 스캔 완료: %lu개 발견", (unsigned long)g_hitCount);
    }
    return TRUE;
}

static BOOL perform_next_scan(DWORD pid, uint8_t op, const char *valStr, char *outMsg, size_t msgCap) {
    if (g_hitCount == 0 || !g_hits) {
        snprintf(outMsg, msgCap, "먼저 새 스캔을 실행해 주세요");
        return FALSE;
    }

    double targetVal = 0.0;
    int64_t targetInt = 0;
    BOOL hasFrac = FALSE;
    if (op == OP_EQ) {
        if (!parse_user_number(valStr, &targetVal, &targetInt, &hasFrac)) {
            snprintf(outMsg, msgCap, "재검색할 숫자를 입력해 주세요");
            return FALSE;
        }
    }

    HANDLE hProc = OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, FALSE, pid);
    if (!hProc) {
        snprintf(outMsg, msgCap, "게임 프로세스 열기 실패 (PID %lu)", (unsigned long)pid);
        return FALSE;
    }

    size_t writeIdx = 0;
    for (size_t i = 0; i < g_hitCount; i++) {
        CheatHit h = g_hits[i];
        uint64_t curRaw = 0;
        if (!read_typed_value(hProc, h.addr, h.valType, &curRaw)) {
            continue;
        }
        BOOL keep = FALSE;
        if (op == OP_EQ) {
            keep = raw_matches_exact(curRaw, h.valType, targetVal, targetInt, hasFrac);
        } else {
            double prevD = raw_to_double(h.lastRaw, h.valType);
            double curD = raw_to_double(curRaw, h.valType);
            if (!isfinite(curD)) {
                keep = FALSE;
            } else if (op == OP_INC) {
                keep = curD > prevD + 1e-6;
            } else if (op == OP_DEC) {
                keep = curD < prevD - 1e-6;
            } else if (op == OP_CHG) {
                keep = fabs(curD - prevD) > 1e-6;
            } else if (op == OP_UNCHG) {
                keep = fabs(curD - prevD) <= 1e-6;
            }
        }
        if (keep) {
            h.lastRaw = curRaw;
            g_hits[writeIdx++] = h;
        }
    }

    CloseHandle(hProc);
    g_hitCount = writeIdx;
    g_scanTruncated = FALSE;
    snprintf(outMsg, msgCap, "재검색 완료: %lu개 남음", (unsigned long)g_hitCount);
    return TRUE;
}

static int find_freeze_index(uint64_t addr, uint8_t valType) {
    for (int i = 0; i < MAX_FREEZE_ENTRIES; i++) {
        if (g_freezes[i].active && g_freezes[i].addr == addr && g_freezes[i].valType == valType) {
            return i;
        }
    }
    return -1;
}

static int count_active_freezes(void) {
    int c = 0;
    for (int i = 0; i < MAX_FREEZE_ENTRIES; i++) {
        if (g_freezes[i].active) c++;
    }
    return c;
}

static void tick_active_freezes(void) {
    if (g_targetPid == 0 || count_active_freezes() == 0) return;
    HANDLE hProc = OpenProcess(PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_QUERY_INFORMATION, FALSE, g_targetPid);
    if (!hProc) {
        if (!is_pid_alive(g_targetPid)) {
            ZeroMemory(g_freezes, sizeof(g_freezes));
        }
        return;
    }
    for (int i = 0; i < MAX_FREEZE_ENTRIES; i++) {
        if (!g_freezes[i].active) continue;
        write_typed_value(hProc, g_freezes[i].addr, g_freezes[i].valType, g_freezes[i].rawVal);
    }
    CloseHandle(hProc);
}

static void write_cheat_response(
    const WCHAR *imeDir,
    const char *seqStr,
    BOOL ok,
    const char *msg,
    BOOL includeProcs
) {
    char *out = (char *)HeapAlloc(GetProcessHeap(), 0, 65536);
    if (!out) return;
    size_t pos = 0;
    size_t cap = 65536;

    int wn = snprintf(
        out + pos, cap - pos,
        "seq=%s\nok=%d\nmsg=%s\npid=%lu\nproc=%s\ntotal=%lu\ntruncated=%d\nfreezes=%d\n",
        seqStr ? seqStr : "0",
        ok ? 1 : 0,
        msg ? msg : "",
        (unsigned long)g_targetPid,
        g_targetProcName,
        (unsigned long)g_hitCount,
        g_scanTruncated ? 1 : 0,
        count_active_freezes()
    );
    if (wn > 0) pos += ((size_t)wn < cap - pos) ? (size_t)wn : (cap - pos - 1);

    if (includeProcs && pos + 256 < cap) {
        ProcInfo procs[MAX_PROC_LIST];
        size_t pCount = list_game_processes(procs, MAX_PROC_LIST);
        for (size_t i = 0; i < pCount && pos + 160 < cap; i++) {
            wn = snprintf(
                out + pos, cap - pos,
                "P|%lu|%s\n",
                (unsigned long)procs[i].pid,
                procs[i].name
            );
            if (wn > 0 && (size_t)wn < cap - pos) pos += (size_t)wn;
        }
    }

    HANDLE hProc = g_targetPid != 0
        ? OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, FALSE, g_targetPid)
        : NULL;

    /* Emit top hits with live-read values */
    size_t showCount = g_hitCount < MAX_DISPLAY_HITS ? g_hitCount : MAX_DISPLAY_HITS;
    for (size_t i = 0; i < showCount && pos + 128 < cap; i++) {
        uint64_t raw = g_hits[i].lastRaw;
        if (hProc) {
            uint64_t liveRaw = 0;
            if (read_typed_value(hProc, g_hits[i].addr, g_hits[i].valType, &liveRaw)) {
                raw = liveRaw;
                g_hits[i].lastRaw = liveRaw;
            }
        }
        char valBuf[48];
        format_raw_value(raw, g_hits[i].valType, valBuf, sizeof(valBuf));
        int frozen = find_freeze_index(g_hits[i].addr, g_hits[i].valType) >= 0 ? 1 : 0;
        wn = snprintf(
            out + pos, cap - pos,
            "H|%llX|%s|%s|%d\n",
            (unsigned long long)g_hits[i].addr,
            val_type_code(g_hits[i].valType),
            valBuf,
            frozen
        );
        if (wn > 0 && (size_t)wn < cap - pos) pos += (size_t)wn;
    }

    if (hProc) CloseHandle(hProc);

    /* Emit active frozen entries */
    for (int i = 0; i < MAX_FREEZE_ENTRIES && pos + 128 < cap; i++) {
        if (!g_freezes[i].active) continue;
        char valBuf[48];
        format_raw_value(g_freezes[i].rawVal, g_freezes[i].valType, valBuf, sizeof(valBuf));
        wn = snprintf(
            out + pos, cap - pos,
            "F|%llX|%s|%s\n",
            (unsigned long long)g_freezes[i].addr,
            val_type_code(g_freezes[i].valType),
            valBuf
        );
        if (wn > 0 && (size_t)wn < cap - pos) pos += (size_t)wn;
    }

    WCHAR tmpPath[MAX_PATH];
    WCHAR resPath[MAX_PATH];
    wscpy_s_simple(tmpPath, MAX_PATH, imeDir);
    wscat_s_simple(tmpPath, MAX_PATH, L"\\cheat_res.tmp");
    wscpy_s_simple(resPath, MAX_PATH, imeDir);
    wscat_s_simple(resPath, MAX_PATH, L"\\cheat_res.txt");

    HANDLE hOut = CreateFileW(
        tmpPath,
        GENERIC_WRITE,
        0,
        NULL,
        CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        NULL
    );
    if (hOut != INVALID_HANDLE_VALUE) {
        DWORD written = 0;
        WriteFile(hOut, out, (DWORD)pos, &written, NULL);
        CloseHandle(hOut);
        MoveFileExW(tmpPath, resPath, MOVEFILE_REPLACE_EXISTING);
    }

    HeapFree(GetProcessHeap(), 0, out);
}

static BOOL parse_kv_line(const char *buf, const char *key, char *outVal, size_t cap) {
    outVal[0] = '\0';
    size_t klen = strlen(key);
    const char *p = buf;
    while (*p) {
        const char *lineEnd = p;
        while (*lineEnd && *lineEnd != '\n' && *lineEnd != '\r') lineEnd++;
        size_t lineLen = (size_t)(lineEnd - p);
        if (lineLen > klen + 1 && strncmp(p, key, klen) == 0 && p[klen] == '=') {
            size_t vlen = lineLen - (klen + 1);
            if (vlen >= cap) vlen = cap - 1;
            memcpy(outVal, p + klen + 1, vlen);
            outVal[vlen] = '\0';
            return TRUE;
        }
        p = lineEnd;
        while (*p == '\r' || *p == '\n') p++;
    }
    return FALSE;
}

static BOOL process_cheat_command(const WCHAR *imeDir) {
    WCHAR cmdPath[MAX_PATH];
    wscpy_s_simple(cmdPath, MAX_PATH, imeDir);
    wscat_s_simple(cmdPath, MAX_PATH, L"\\cheat_cmd.bin");

    HANDLE hFile = CreateFileW(
        cmdPath,
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        NULL,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        NULL
    );
    if (hFile == INVALID_HANDLE_VALUE) {
        return FALSE;
    }

    char cmdBuf[2048];
    DWORD got = 0;
    BOOL readOk = ReadFile(hFile, cmdBuf, sizeof(cmdBuf) - 1, &got, NULL);
    CloseHandle(hFile);
    DeleteFileW(cmdPath);

    if (!readOk || got == 0) return FALSE;
    cmdBuf[got] = '\0';

    char seqStr[32], tokStr[64], cmd[32], pidStr[32], typeStr[16], opStr[16], valStr[64], addrStr[32], valTypeStr[16];
    parse_kv_line(cmdBuf, "seq", seqStr, sizeof(seqStr));
    parse_kv_line(cmdBuf, "token", tokStr, sizeof(tokStr));
    parse_kv_line(cmdBuf, "cmd", cmd, sizeof(cmd));
    parse_kv_line(cmdBuf, "pid", pidStr, sizeof(pidStr));
    parse_kv_line(cmdBuf, "type", typeStr, sizeof(typeStr));
    parse_kv_line(cmdBuf, "op", opStr, sizeof(opStr));
    parse_kv_line(cmdBuf, "val", valStr, sizeof(valStr));
    parse_kv_line(cmdBuf, "addr", addrStr, sizeof(addrStr));
    parse_kv_line(cmdBuf, "valtype", valTypeStr, sizeof(valTypeStr));

    if (g_ipcToken[0] != '\0' && strcmp(tokStr, g_ipcToken) != 0) {
        return FALSE;
    }

    DWORD reqPid = (DWORD)strtoul(pidStr, NULL, 10);
    DWORD pid = resolve_target_process(reqPid);

    char msg[256];
    msg[0] = '\0';
    BOOL ok = TRUE;
    BOOL includeProcs = FALSE;

    if (cstr_eq_i(cmd, "procs")) {
        includeProcs = TRUE;
        if (pid == 0) {
            snprintf(msg, sizeof(msg), "실행 중인 게임 프로세스를 찾는 중...");
        } else {
            snprintf(msg, sizeof(msg), "대상: %s (PID %lu)", g_targetProcName, (unsigned long)pid);
        }
    } else if (cstr_eq_i(cmd, "reset")) {
        g_hitCount = 0;
        g_scanTruncated = FALSE;
        snprintf(msg, sizeof(msg), "검색 목록 초기화됨");
    } else if (cstr_eq_i(cmd, "clear_freeze")) {
        ZeroMemory(g_freezes, sizeof(g_freezes));
        snprintf(msg, sizeof(msg), "고정 목록 모두 해제됨");
    } else if (pid == 0) {
        ok = FALSE;
        includeProcs = TRUE;
        snprintf(msg, sizeof(msg), "실행 중인 게임 프로세스를 찾지 못했습니다");
    } else if (cstr_eq_i(cmd, "scan_first")) {
        ok = perform_first_scan(pid, parse_val_type(typeStr), valStr, msg, sizeof(msg));
    } else if (cstr_eq_i(cmd, "scan_next")) {
        ok = perform_next_scan(pid, parse_scan_op(opStr), valStr, msg, sizeof(msg));
    } else if (cstr_eq_i(cmd, "refresh")) {
        snprintf(msg, sizeof(msg), "현재 값 새로고침 완료 (%lu개)", (unsigned long)g_hitCount);
    } else if (cstr_eq_i(cmd, "write")) {
        uint64_t addr = strtoull(addrStr, NULL, 16);
        uint8_t vt = parse_val_type(valTypeStr);
        if (vt == VAL_AUTO) vt = VAL_I32;
        double d = 0.0;
        int64_t iv = 0;
        BOOL hf = FALSE;
        if (addr == 0 || !parse_user_number(valStr, &d, &iv, &hf)) {
            ok = FALSE;
            snprintf(msg, sizeof(msg), "주소 또는 새 값이 올바르지 않습니다");
        } else {
            uint64_t raw = values_to_raw(d, iv, hf, vt);
            HANDLE hProc = OpenProcess(PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_QUERY_INFORMATION, FALSE, pid);
            if (!hProc) {
                ok = FALSE;
                snprintf(msg, sizeof(msg), "프로세스 쓰기 권한 열기 실패");
            } else {
                ok = write_typed_value(hProc, addr, vt, raw);
                CloseHandle(hProc);
                if (ok) {
                    int fi = find_freeze_index(addr, vt);
                    if (fi >= 0) g_freezes[fi].rawVal = raw;
                    snprintf(msg, sizeof(msg), "값 변경 완료 -> %s", valStr);
                } else {
                    snprintf(msg, sizeof(msg), "메모리 쓰기 실패 (보호된 주소)");
                }
            }
        }
    } else if (cstr_eq_i(cmd, "write_all")) {
        double d = 0.0;
        int64_t iv = 0;
        BOOL hf = FALSE;
        if (g_hitCount == 0 || !parse_user_number(valStr, &d, &iv, &hf)) {
            ok = FALSE;
            snprintf(msg, sizeof(msg), "변경할 대상 또는 숫자가 올바르지 않습니다");
        } else {
            HANDLE hProc = OpenProcess(PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_QUERY_INFORMATION, FALSE, pid);
            if (!hProc) {
                ok = FALSE;
                snprintf(msg, sizeof(msg), "프로세스 쓰기 권한 열기 실패");
            } else {
                size_t limit = g_hitCount < 64 ? g_hitCount : 64;
                size_t changed = 0;
                for (size_t i = 0; i < limit; i++) {
                    uint64_t raw = values_to_raw(d, iv, hf, g_hits[i].valType);
                    if (write_typed_value(hProc, g_hits[i].addr, g_hits[i].valType, raw)) {
                        g_hits[i].lastRaw = raw;
                        int fi = find_freeze_index(g_hits[i].addr, g_hits[i].valType);
                        if (fi >= 0) g_freezes[fi].rawVal = raw;
                        changed++;
                    }
                }
                CloseHandle(hProc);
                snprintf(msg, sizeof(msg), "%lu개 주소 값을 %s(으)로 변경", (unsigned long)changed, valStr);
            }
        }
    } else if (cstr_eq_i(cmd, "freeze")) {
        uint64_t addr = strtoull(addrStr, NULL, 16);
        uint8_t vt = parse_val_type(valTypeStr);
        if (vt == VAL_AUTO) vt = VAL_I32;
        uint64_t raw = 0;
        BOOL haveVal = FALSE;
        double d = 0.0;
        int64_t iv = 0;
        BOOL hf = FALSE;
        if (valStr[0] && parse_user_number(valStr, &d, &iv, &hf)) {
            raw = values_to_raw(d, iv, hf, vt);
            haveVal = TRUE;
        } else {
            HANDLE hProc = OpenProcess(PROCESS_VM_READ, FALSE, pid);
            if (hProc) {
                haveVal = read_typed_value(hProc, addr, vt, &raw);
                CloseHandle(hProc);
            }
        }
        if (addr == 0 || !haveVal) {
            ok = FALSE;
            snprintf(msg, sizeof(msg), "고정할 값을 읽지 못했습니다");
        } else {
            int idx = find_freeze_index(addr, vt);
            if (idx < 0) {
                for (int i = 0; i < MAX_FREEZE_ENTRIES; i++) {
                    if (!g_freezes[i].active) {
                        idx = i;
                        break;
                    }
                }
            }
            if (idx < 0) {
                ok = FALSE;
                snprintf(msg, sizeof(msg), "최대 %d개까지 고정할 수 있습니다", MAX_FREEZE_ENTRIES);
            } else {
                g_freezes[idx].addr = addr;
                g_freezes[idx].valType = vt;
                g_freezes[idx].rawVal = raw;
                g_freezes[idx].active = 1;
                HANDLE hProc = OpenProcess(PROCESS_VM_WRITE | PROCESS_VM_OPERATION | PROCESS_QUERY_INFORMATION, FALSE, pid);
                if (hProc) {
                    write_typed_value(hProc, addr, vt, raw);
                    CloseHandle(hProc);
                }
                char vbuf[48];
                format_raw_value(raw, vt, vbuf, sizeof(vbuf));
                snprintf(msg, sizeof(msg), "값 고정됨: %s", vbuf);
            }
        }
    } else if (cstr_eq_i(cmd, "unfreeze")) {
        uint64_t addr = strtoull(addrStr, NULL, 16);
        uint8_t vt = parse_val_type(valTypeStr);
        int removed = 0;
        for (int i = 0; i < MAX_FREEZE_ENTRIES; i++) {
            if (g_freezes[i].active && g_freezes[i].addr == addr && (vt == VAL_AUTO || g_freezes[i].valType == vt)) {
                g_freezes[i].active = 0;
                removed++;
            }
        }
        snprintf(msg, sizeof(msg), removed > 0 ? "고정 해제됨" : "해제할 고정 항목이 없습니다");
    } else {
        ok = FALSE;
        snprintf(msg, sizeof(msg), "알 수 없는 명령: %s", cmd);
    }

    write_cheat_response(imeDir, seqStr, ok, msg, includeProcs);
    return TRUE;
}

/* ============================================================================
 * PART 3: DIRECTORY RESOLUTION & MAIN EVENT LOOP
 * ========================================================================== */

static BOOL dir_exists(const WCHAR *path) {
    DWORD attr = GetFileAttributesW(path);
    return (attr != INVALID_FILE_ATTRIBUTES) && ((attr & FILE_ATTRIBUTE_DIRECTORY) != 0);
}

static void write_bridge_heartbeat(const WCHAR *imeDir) {
    DWORD gamePid = g_targetPid;
    char gameName[128];
    gameName[0] = '\0';
    if (gamePid != 0 && is_pid_alive(gamePid)) {
        snprintf(gameName, sizeof(gameName), "%s", g_targetProcName);
    } else {
        DWORD winPid = 0;
        if (has_visible_game_window(&winPid, NULL) && winPid != 0) {
            gamePid = winPid;
            lookup_process_name(winPid, gameName, sizeof(gameName));
        }
    }

    HWND target = resolve_focus_window();
    char line[384];
    int n = snprintf(
        line,
        sizeof(line),
        "alive=%lu\narch=%d\npid=%lu\ngame_pid=%lu\ngame=%s\nfg=%llX\nfreezes=%d\nlast_ime=%s\n",
        (unsigned long)GetTickCount(),
        (int)(sizeof(void *) * 8),
        (unsigned long)g_selfPid,
        (unsigned long)gamePid,
        gameName,
        (unsigned long long)(uintptr_t)target,
        count_active_freezes(),
        g_lastImeInfo
    );
    if (n <= 0) return;
    if ((size_t)n >= sizeof(line)) {
        n = (int)(sizeof(line) - 1);
    }

    WCHAR tmpPath[MAX_PATH];
    WCHAR statusPath[MAX_PATH];
    wscpy_s_simple(tmpPath, MAX_PATH, imeDir);
    wscat_s_simple(tmpPath, MAX_PATH, L"\\bridge_status.tmp");
    wscpy_s_simple(statusPath, MAX_PATH, imeDir);
    wscat_s_simple(statusPath, MAX_PATH, L"\\bridge_status.txt");

    HANDLE hOut = CreateFileW(
        tmpPath,
        GENERIC_WRITE,
        0,
        NULL,
        CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        NULL
    );
    if (hOut != INVALID_HANDLE_VALUE) {
        DWORD written = 0;
        WriteFile(hOut, line, (DWORD)n, &written, NULL);
        CloseHandle(hOut);
        MoveFileExW(tmpPath, statusPath, MOVEFILE_REPLACE_EXISTING);
    }
}

static const WCHAR *parse_next_cmd_arg(const WCHAR *p, WCHAR *outBuf, size_t cap) {
    outBuf[0] = L'\0';
    if (!p) return NULL;
    while (*p == L' ' || *p == L'\t') p++;
    if (!*p) return p;
    size_t i = 0;
    if (*p == L'"') {
        p++;
        while (*p && *p != L'"') {
            if (i + 1 < cap) outBuf[i++] = *p;
            p++;
        }
        if (*p == L'"') p++;
    } else {
        while (*p && *p != L' ' && *p != L'\t') {
            if (i + 1 < cap) outBuf[i++] = *p;
            p++;
        }
    }
    outBuf[i] = L'\0';
    return p;
}

static void resolve_ime_dir(WCHAR *outDir, size_t cap, const WCHAR *cmdLine) {
    outDir[0] = L'\0';
    if (cmdLine && *cmdLine) {
        const WCHAR *p = parse_next_cmd_arg(cmdLine, outDir, cap);
        WCHAR tokW[64];
        WCHAR exeW[128];
        p = parse_next_cmd_arg(p, tokW, sizeof(tokW) / sizeof(tokW[0]));
        parse_next_cmd_arg(p, exeW, sizeof(exeW) / sizeof(exeW[0]));
        if (tokW[0]) {
            wstr_to_utf8(tokW, g_ipcToken, (int)sizeof(g_ipcToken));
        }
        if (exeW[0]) {
            wstr_to_utf8(exeW, g_expectedExeName, (int)sizeof(g_expectedExeName));
        }
        size_t len = wslen(outDir);
        while (len > 3 && (outDir[len - 1] == L'\\' || outDir[len - 1] == L'/')) {
            outDir[--len] = L'\0';
        }
        if (outDir[0] && dir_exists(outDir)) return;
    }

    const WCHAR *fallbacks[] = {
        L"D:\\KoraPcGames\\ime",
        L"Z:\\storage\\emulated\\0\\Download\\KoraPcGames\\ime",
        L"Z:\\sdcard\\Download\\KoraPcGames\\ime"
    };
    for (size_t i = 0; i < sizeof(fallbacks) / sizeof(fallbacks[0]); i++) {
        if (dir_exists(fallbacks[i])) {
            wscpy_s_simple(outDir, cap, fallbacks[i]);
            return;
        }
    }

    WCHAR cwd[MAX_PATH];
    DWORD cwdLen = GetCurrentDirectoryW(MAX_PATH, cwd);
    if (cwdLen > 0 && cwdLen < MAX_PATH && dir_exists(cwd)) {
        wscpy_s_simple(outDir, cap, cwd);
        return;
    }

    wscpy_s_simple(outDir, cap, fallbacks[0]);
}

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, LPWSTR lpCmdLine, int nCmdShow) {
    (void)hInstance;
    (void)hPrevInstance;
    (void)nCmdShow;

    HANDLE hStopEvent = CreateEventW(NULL, TRUE, FALSE, L"Local\\KoraStudioImeBridgeStopV1");
    HANDLE hMutex = CreateMutexW(NULL, TRUE, L"Local\\KoraStudioImeBridgeV1");
    if (hMutex != NULL && GetLastError() == ERROR_ALREADY_EXISTS) {
        if (hStopEvent) {
            SetEvent(hStopEvent);
        }
        DWORD wr = WaitForSingleObject(hMutex, 3000);
        if (wr != WAIT_OBJECT_0 && wr != WAIT_ABANDONED) {
            CloseHandle(hMutex);
            if (hStopEvent) {
                ResetEvent(hStopEvent);
                CloseHandle(hStopEvent);
            }
            return 0;
        }
    }
    if (hStopEvent) {
        ResetEvent(hStopEvent);
    }

    g_selfPid = GetCurrentProcessId();
    ZeroMemory(g_freezes, sizeof(g_freezes));

    WCHAR imeDir[MAX_PATH];
    resolve_ime_dir(imeDir, MAX_PATH, lpCmdLine);

    uint8_t *scratchBuf = (uint8_t *)HeapAlloc(GetProcessHeap(), 0, MAX_PAYLOAD_BYTES);
    if (!scratchBuf) {
        if (hMutex) {
            ReleaseMutex(hMutex);
            CloseHandle(hMutex);
        }
        if (hStopEvent) {
            CloseHandle(hStopEvent);
        }
        return 1;
    }

    write_bridge_heartbeat(imeDir);

    DWORD startTick = GetTickCount();
    DWORD lastWindowCheck = startTick;
    DWORD lastFreezeTick = startTick;
    DWORD lastHeartbeatTick = startTick;
    BOOL seenGameWindow = FALSE;
    int noWindowSeconds = 0;

    for (;;) {
        if (hStopEvent && WaitForSingleObject(hStopEvent, 0) == WAIT_OBJECT_0) {
            break;
        }
        BOOL didWork = FALSE;
        if (process_next_ime_message(imeDir, scratchBuf)) {
            didWork = TRUE;
            write_bridge_heartbeat(imeDir);
        }
        if (process_cheat_command(imeDir)) {
            didWork = TRUE;
            write_bridge_heartbeat(imeDir);
        }
        if (!didWork) {
            Sleep(POLL_INTERVAL_MS);
        }

        DWORD now = GetTickCount();
        if ((now - lastFreezeTick) >= FREEZE_INTERVAL_MS) {
            lastFreezeTick = now;
            tick_active_freezes();
        }

        if ((now - lastHeartbeatTick) >= 2000) {
            lastHeartbeatTick = now;
            write_bridge_heartbeat(imeDir);
        }

        if ((now - lastWindowCheck) >= 1000) {
            lastWindowCheck = now;
            if (has_visible_game_window(NULL, NULL)) {
                seenGameWindow = TRUE;
                noWindowSeconds = 0;
            } else {
                DWORD elapsed = now - startTick;
                if (seenGameWindow) {
                    noWindowSeconds++;
                    if (noWindowSeconds >= 15) {
                        break;
                    }
                } else if (elapsed >= 120000) {
                    break;
                }
            }
        }
    }

    if (g_hits) HeapFree(GetProcessHeap(), 0, g_hits);
    if (g_scanChunk) HeapFree(GetProcessHeap(), 0, g_scanChunk);
    HeapFree(GetProcessHeap(), 0, scratchBuf);
    if (hMutex) {
        ReleaseMutex(hMutex);
        CloseHandle(hMutex);
    }
    if (hStopEvent) {
        CloseHandle(hStopEvent);
    }
    return 0;
}

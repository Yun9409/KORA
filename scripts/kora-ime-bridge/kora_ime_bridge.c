/*
 * Kora Studio Wine Unicode IME Bridge (kora_ime_bridge.c)
 *
 * Lightweight background Win32 helper launched alongside PC games inside Wine / Winlator.
 * Watches Download/.KoraGames/ime/msg_*.bin written by KoraPcImeOverlayService on Android
 * and injects UTF-16LE (Korean / CJK / Unicode) text directly into the foreground game window.
 *
 * Compile (32-bit x86 PE for universal Wine / WoW64 / Box64 / FEXCore / ARM64EC compatibility):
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
#include <stdint.h>
#include <string.h>

#ifndef MAPVK_VK_TO_VSC
#define MAPVK_VK_TO_VSC 0
#endif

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

static DWORD g_selfPid = 0;

typedef struct {
    BOOL found;
} GameWindowProbe;

static BOOL str_eq_i(const WCHAR *a, const WCHAR *b) {
    while (*a && *b) {
        WCHAR ca = *a++;
        WCHAR cb = *b++;
        if (ca >= L'A' && ca <= L'Z') ca = (WCHAR)(ca - L'A' + L'a');
        if (cb >= L'A' && cb <= L'Z') cb = (WCHAR)(cb - L'A' + L'a');
        if (ca != cb) return FALSE;
    }
    return *a == 0 && *b == 0;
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
    if ((rc.right - rc.left) < 64 || (rc.bottom - rc.top) < 64) return TRUE;

    WCHAR cls[64];
    int len = GetClassNameW(hwnd, cls, 64);
    if (len > 0) {
        if (str_eq_i(cls, L"#32769") ||
            str_eq_i(cls, L"Desktop") ||
            str_eq_i(cls, L"Progman") ||
            str_eq_i(cls, L"Shell_TrayWnd") ||
            str_eq_i(cls, L"WorkerW") ||
            str_eq_i(cls, L"ConsoleWindowClass") ||
            str_eq_i(cls, L"tooltips_class32")) {
            return TRUE;
        }
    }

    probe->found = TRUE;
    return FALSE;
}

static BOOL has_visible_game_window(void) {
    GameWindowProbe probe;
    probe.found = FALSE;
    EnumWindows(enum_game_windows_proc, (LPARAM)&probe);
    return probe.found;
}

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
    WORD scCtrl = (WORD)MapVirtualKeyW(VK_CONTROL, MAPVK_VK_TO_VSC);
    WORD scKey = (WORD)MapVirtualKeyW(vkKey, MAPVK_VK_TO_VSC);
    INPUT seq[4];
    ZeroMemory(seq, sizeof(seq));

    seq[0].type = INPUT_KEYBOARD;
    seq[0].ki.wVk = VK_CONTROL;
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
    seq[3].ki.wVk = VK_CONTROL;
    seq[3].ki.wScan = scCtrl;
    seq[3].ki.dwFlags = KEYEVENTF_KEYUP;

    SendInput(1, &seq[0], sizeof(INPUT));
    Sleep(15);
    SendInput(1, &seq[1], sizeof(INPUT));
    Sleep(18);
    SendInput(1, &seq[2], sizeof(INPUT));
    Sleep(12);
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
    HWND fg = GetForegroundWindow();
    if (!fg) return NULL;
    DWORD tid = GetWindowThreadProcessId(fg, NULL);
    if (tid != 0) {
        GUITHREADINFO gti;
        ZeroMemory(&gti, sizeof(gti));
        gti.cbSize = sizeof(GUITHREADINFO);
        if (GetGUIThreadInfo(tid, &gti) && gti.hwndFocus != NULL) {
            return gti.hwndFocus;
        }
    }
    return fg;
}

static void send_unicode_via_wm_char(const WCHAR *text, size_t count) {
    HWND target = resolve_focus_window();
    if (!target) {
        send_unicode_via_sendinput(text, count);
        return;
    }
    for (size_t i = 0; i < count; i++) {
        WCHAR ch = text[i];
        if (ch == L'\r') continue;
        if (ch == L'\n') {
            PostMessageW(target, WM_KEYDOWN, VK_RETURN, 0x001C0001);
            PostMessageW(target, WM_CHAR, VK_RETURN, 0x001C0001);
            PostMessageW(target, WM_KEYUP, VK_RETURN, 0xC01C0001);
            Sleep(12);
            continue;
        }
        PostMessageW(target, WM_CHAR, (WPARAM)ch, 1);
        Sleep(6);
    }
}

static void inject_payload(const uint8_t *buf, DWORD size) {
    if (size < 8) return;
    if (buf[0] != KORA_MAGIC_0 ||
        buf[1] != KORA_MAGIC_1 ||
        buf[2] != KORA_MAGIC_2 ||
        buf[3] != KORA_MAGIC_3) {
        return;
    }

    uint8_t mode = buf[4];
    uint8_t flags = buf[5];
    uint8_t bsCount = buf[6];
    uint8_t delayMs = buf[7];

    if (delayMs > 0) {
        Sleep((DWORD)delayMs);
    }

    if (flags & KORA_FLAG_SELECT_ALL) {
        send_ctrl_combo('A');
        Sleep(25);
    }

    for (unsigned int i = 0; i < (unsigned int)bsCount; i++) {
        send_vk_tap(VK_BACK, 10);
        Sleep(10);
    }

    size_t textBytes = (size_t)(size - 8);
    size_t charCount = textBytes / sizeof(WCHAR);
    const WCHAR *text = (const WCHAR *)(buf + 8);

    if (charCount > 0) {
        if (mode == KORA_MODE_CLIPBOARD_PASTE) {
            if (set_wine_clipboard_unicode(text, charCount)) {
                Sleep(30);
                send_ctrl_combo('V');
                Sleep(35);
            } else {
                send_unicode_via_sendinput(text, charCount);
            }
        } else if (mode == KORA_MODE_WM_CHAR_POST) {
            send_unicode_via_wm_char(text, charCount);
        } else {
            send_unicode_via_sendinput(text, charCount);
        }
    }

    if (flags & KORA_FLAG_SEND_ENTER) {
        Sleep(35);
        send_vk_tap(VK_RETURN, 16);
    }
}

static BOOL dir_exists(const WCHAR *path) {
    DWORD attr = GetFileAttributesW(path);
    return (attr != INVALID_FILE_ATTRIBUTES) && ((attr & FILE_ATTRIBUTE_DIRECTORY) != 0);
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

static void resolve_ime_dir(WCHAR *outDir, size_t cap, const WCHAR *cmdLine) {
    outDir[0] = L'\0';
    if (cmdLine && *cmdLine) {
        const WCHAR *p = cmdLine;
        while (*p == L' ' || *p == L'\t') p++;
        if (*p == L'"') {
            p++;
            size_t i = 0;
            while (*p && *p != L'"' && i + 1 < cap) outDir[i++] = *p++;
            outDir[i] = L'\0';
        } else if (*p) {
            size_t i = 0;
            while (*p && *p != L' ' && *p != L'\t' && i + 1 < cap) outDir[i++] = *p++;
            outDir[i] = L'\0';
        }
        size_t len = wslen(outDir);
        while (len > 3 && (outDir[len - 1] == L'\\' || outDir[len - 1] == L'/')) {
            outDir[--len] = L'\0';
        }
        if (outDir[0] && dir_exists(outDir)) return;
    }

    const WCHAR *fallbacks[] = {
        L"D:\\.KoraGames\\ime",
        L"Z:\\storage\\emulated\\0\\Download\\.KoraGames\\ime",
        L"Z:\\sdcard\\Download\\.KoraGames\\ime"
    };
    for (size_t i = 0; i < sizeof(fallbacks) / sizeof(fallbacks[0]); i++) {
        if (dir_exists(fallbacks[i])) {
            wscpy_s_simple(outDir, cap, fallbacks[i]);
            return;
        }
    }
    wscpy_s_simple(outDir, cap, fallbacks[0]);
}

static BOOL process_next_queued_message(const WCHAR *imeDir, uint8_t *scratchBuf) {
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
        inject_payload(scratchBuf, readBytes);
        return TRUE;
    }
    return FALSE;
}

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, LPWSTR lpCmdLine, int nCmdShow) {
    (void)hInstance;
    (void)hPrevInstance;
    (void)nCmdShow;

    HANDLE hMutex = CreateMutexW(NULL, TRUE, L"Local\\KoraStudioImeBridgeV1");
    if (hMutex != NULL && GetLastError() == ERROR_ALREADY_EXISTS) {
        CloseHandle(hMutex);
        return 0;
    }

    g_selfPid = GetCurrentProcessId();

    WCHAR imeDir[MAX_PATH];
    resolve_ime_dir(imeDir, MAX_PATH, lpCmdLine);

    uint8_t *scratchBuf = (uint8_t *)HeapAlloc(GetProcessHeap(), 0, MAX_PAYLOAD_BYTES);
    if (!scratchBuf) {
        if (hMutex) CloseHandle(hMutex);
        return 1;
    }

    DWORD startTick = GetTickCount();
    DWORD lastWindowCheck = startTick;
    BOOL seenGameWindow = FALSE;
    int noWindowSeconds = 0;

    for (;;) {
        if (!process_next_queued_message(imeDir, scratchBuf)) {
            Sleep(POLL_INTERVAL_MS);
        }

        DWORD now = GetTickCount();
        if ((now - lastWindowCheck) >= 1000) {
            lastWindowCheck = now;
            if (has_visible_game_window()) {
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
                    /* No game window appeared within 2 minutes of startup; exit cleanly. */
                    break;
                }
            }
        }
    }

    HeapFree(GetProcessHeap(), 0, scratchBuf);
    if (hMutex) {
        ReleaseMutex(hMutex);
        CloseHandle(hMutex);
    }
    return 0;
}

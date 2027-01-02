# ClauseDiff 30초 실제 화면 데모 (MP4 + GIF)

> **3줄 요약**
> 1. **완료.** Build Break (Convex.dev) ClauseDiff 제출용 **30.000초 실제 화면 데모**를 로컬 0원(Playwright Chromium + Pillow + NumPy/SciPy + FFmpeg)으로 완성했다. 주 산출물은 `clausediff_demo_30s.mp4` (1920x1080, 30 fps, 900프레임, 30.000초, H.264 High yuv420p +faststart, AAC LC 48 kHz 스테레오, 18,235,969 bytes = 17.39 MiB), README 상단용 `clausediff_demo_12s.gif` (720x405, 12 fps, 144프레임, 12.000초, 6.93 MiB), `demo_contact_sheet.jpg` (2500x1806, 최종 MP4에서 25컷 직접 추출).
> 2. **실제 화면.** 로컬 Flask + SQLite + SSE 앱을 `CLAUSEDIFF_STORE=memory`로 띄우고 Chromium(DSF 2, 1920x1080)으로 직접 조작해 22장의 플레이트를 캡처했다. 4컷은 ① 새 문서 붙여넣기와 분석(18개 규칙, 100점 TRAP ALERT, 발견 9건) ② 스냅샷 LCS 단어 diff(+66 risk, 취소선과 강조) ③ 마감일 충돌(7 Feb vs 15 Feb)과 시간대 변환(15 Jan 2027 17:00 PT = 16 Jan 2027 10:00 KST) ④ 두 탭 실시간 제보(SSE 반영 0.145초, 확인 수 0에서 1로 양쪽 탭 동기화)이다.
> 3. **검증.** `work/qc_gate.py video` **exit 0**(WARN 0), `build/check_demo.py` 전 항목 PASS(`qc/demo-qc.txt`), 최종 MP4 오디오 **-14.0 LUFS / True Peak -1.2 dBFS / LRA 3.6 LU**, 자막 204개 문자 글리프 누락 0(tofu 0), 콘솔 오류 0. 원본 폴더는 무수정 보존(SHA256SUMS.txt 84/84 OK). 이 데모를 만든 작업에서는 외부 업로드, GitHub push, 제출은 0건이었다. ClauseDiff는 이후 Convex에 배포되어 라이브 앱 https://unique-boar-93.convex.site 와 공개 저장소 https://github.com/hinema-meai/clausediff 로 공개되어 있다(2027-01-01 HTTP 200 확인).

---

## 1. 산출물 (`contests/convex-buildbreak-2027/demo-30s/`)

| 파일 | 내용 |
| - | - |
| `clausediff_demo_30s.mp4` | **본 산출물.** 30.000초. 1920x1080, 30 fps, 900프레임, H.264 High yuv420p, AAC LC 48 kHz 스테레오 194 kbps, -14.0 LUFS, faststart(moov@36 < mdat@33258). 17.39 MiB (20 MiB 이하) |
| `clausediff_demo_12s.gif` | README 상단용 12초 요약 GIF. 720x405, 12 fps, 144프레임, 6.93 MiB (8 MiB 이하). 최종 MP4에서 6개 구간을 잘라 재인코딩 |
| `demo_contact_sheet.jpg` | 최종 MP4에서 프레임 번호로 뽑은 5x5 = 25컷 콘택트 시트. 컷마다 프레임 번호, 타임코드, 구간 이름 |
| `README-demo.md` | 이 문서 |
| `SHA256SUMS_demo.txt` | 산출물, 스크립트, 오디오, QC 로그의 SHA-256 |
| `plates/` | 실제 앱 캡처 22장 (뷰포트 18장 3840x2160, 요소 크롭 4장)과 `meta.json` (요소 좌표와 실측 사실) |
| `audio/` | 합성 마스터 `clausediff_demo_30s_master.wav` (48 kHz 스테레오 24-bit), float32 중간본, `master-log.json` |
| `build/` | `capture_plates.py`, `timeline.py`, `render_video.py`, `synth_audio.py`, `make_gif.py`, `make_contact_sheet.py`, `check_demo.py`, `fonts/` |
| `qc/` | `qc_gate-video.txt`, `demo-qc.txt`, `demo-qc-summary.json`, `audio-loudness-mp4.txt`, `text_layers.json`, `contact_sheet_manifest.json` |
| `frames_check/` | 최종 MP4에서 뽑은 검수 프레임 8장 (`frames_check/mp4/`) |

## 2. 30초 타임라인

| 구간 | 화면 | 근거 플레이트 |
| - | - | - |
| 0.00 - 2.40 | 타이틀 카드: "Organisers edit the rules. ClauseDiff catches the clause that costs you the prize." + 18 rules / 0 LLM at runtime / Deterministic | 코드 렌더 |
| 2.40 - 9.10 | **컷 1 붙여넣기와 파싱.** "+ Check a new document" 클릭, "Grant call" 샘플 선택, 제목 입력, "Analyze document" 클릭, 100/100 TRAP ALERT와 발견 9건, 인용 문장과 "Ask the organiser" 질문 강조 | `01_home`, `02_dialog_open`, `03_dialog_filled`, `04_analyzed_top`, `05_analyzed_findings` |
| 9.10 - 15.90 | **컷 2 스냅샷 diff.** "What changed since 20 Dec 2026" 패널 줌인, 변경 칩 7개("Deadline changed 15 Feb 2027 -> 7 Feb 2027", "AI policy changed Allowed only if declared -> Banned in the main category", "New trap..." 5개, "+66 risk"), 6개 문단의 취소선(빨강)과 추가(초록) 단어 강조 | `06_diff_panel` |
| 15.90 - 21.50 | **컷 3 마감과 시간대.** Northern Lights "2 different deadlines appear in the text: 7 Feb 2027, 15 Feb 2027. Submit before the earliest (7 Feb 2027)." 그리고 Build Break 문서 "15 Jan 2027, 17:00 PT = 16 Jan 2027, 10:00 KST", "18 days left", "No AI clause found", "Prize is a gift card, not cash" | `08_nl_top`, `09_buildbreak_top` |
| 21.50 - 27.20 | **컷 4 커뮤니티 실시간.** 제보 폼에 "The rules PDF says 7 Feb, but the website still shows 15 Feb. Two deadlines in one document." 입력, Post report 클릭, "just now" 표시, 두 탭 분할 화면(TAB A 게시, TAB B 새로고침 없음), TAB A에서 Confirm 클릭 후 양쪽 탭 "Confirm 1" | `12_community_typed`, `13_tabA_posted`, `el_community_A*`, `el_community_B*` |
| 27.20 - 30.00 | 엔드 카드: ClauseDiff, "Read the fine print before you build.", Deterministic rulebook 0 LLM / Convex + Firecrawl, Build Break 2026-27 / 81 tests TS-Python parity, "Local demo: python3 app.py" | 코드 렌더 |

자막 카드는 하단 좌측에 영어 헤드라인(Inter 600)과 한국어 한 줄(Noto Sans KR Bold)을 함께 띄운다. 무대사이며 내레이션은 없다.

## 3. 실제 앱에서 측정한 사실 (`plates/meta.json`)

| 항목 | 실측 |
| - | - |
| 초기 상태 | 문서 3, 발견 27, 제보 3, 규칙 18 |
| 새 문서 분석 | 제목 "Coastal Resilience Grant 2027 - rules", 위험 100, TRAP ALERT, 발견 9, 문서 목록 4개 |
| 스냅샷 diff | 변경 칩 7, 문단 블록 6, 삭제 단어 13, 추가 단어 14, 위험 +66 |
| 마감 변환 | Build Break 15 Jan 2027, 17:00 PT = 16 Jan 2027, 10:00 KST, 18 days left |
| SSE | 게시 클릭 후 Tab A 표시 0.045초, Tab B 표시 0.145초 (새로고침 없음), 제보 3에서 4로 증가 |
| 확인 동기화 | Tab A Confirm 1, Tab B Confirm 1 |
| 콘솔 오류 | Tab A 0, Tab B 0 |

## 4. 오디오

- 내레이션 없는 앰비언트: Am9, Fmaj9, Cmaj9, G6/9 네 화음 패드(7.5초씩 교차), 여기에 타임라인과 같은 시간표로 합성한 UI 소리(클릭, 샘플 선택, 분석, 강조 틱, 제보, SSE 핑, 확정 팝, 컷 전환 저음과 휘슬, 타이틀과 엔드 카드 벨)를 섞었다.
- 마스터: `audio/clausediff_demo_30s_master.wav` **-14.0 LUFS**, 최종 MP4 AAC 디코드 기준 **-14.0 LUFS / True Peak -1.2 dBFS / LRA 3.6 LU**.

## 5. 재현 순서 (모두 로컬, 네트워크 0)

```bash
cd contests/convex-buildbreak-2027/demo-30s
# 1) 실제 앱 캡처 (Flask 서버를 메모리 저장소로 자동 기동, Chromium 조작과 실측 meta.json 생성)
LD_LIBRARY_PATH=/workspace/.local/pwlibs/usr/lib/x86_64-linux-gnu python3 build/capture_plates.py
# 2) 영상 프레임 렌더 (900프레임 -> tmp/video_only.mp4)와 오디오 합성
python3 build/render_video.py --out tmp/video_only.mp4 --preset slow --crf 20
python3 build/synth_audio.py
# 3) 먹싱 (H.264 copy + AAC + faststart)
ffmpeg -y -i tmp/video_only.mp4 -i audio/clausediff_demo_30s_master.wav -map 0:v:0 -map 1:a:0 \
  -c:v copy -c:a aac -b:a 192k -ar 48000 -ac 2 -movflags +faststart -shortest clausediff_demo_30s.mp4
# 4) GIF, 콘택트 시트, QC
python3 build/make_gif.py
python3 build/make_contact_sheet.py
python3 /workspace/work/qc_gate.py video clausediff_demo_30s.mp4 --max-mb 20
python3 build/check_demo.py
```

## 6. QC 결과

- `python3 work/qc_gate.py video clausediff_demo_30s.mp4 --max-mb 20` -> **exit 0**, WARN 0 (`qc/qc_gate-video.txt`)
- `python3 build/check_demo.py` -> **ALL PASS** (`qc/demo-qc.txt`, 18개 항목): 크기 17.39 MiB, 1920x1080 H.264 High yuv420p, 30 fps 900프레임, 30.000초, AAC LC 48 kHz 스테레오, faststart, -14.0 LUFS, True Peak -1.2 dBFS, GIF 6.93 MiB 144프레임 12.000초, 콘택트 시트 25컷, 글리프 누락 0
- 원본 보존: `sha256sum -c ../SHA256SUMS.txt` **84/84 OK**. 캡처 중 생성된 `app/clausediff/__pycache__`는 삭제했다.

## 7. 정직 고지

- 화면은 **로컬 Python 참조 구현(Flask + SQLite + SSE)**을 실제로 조작한 캡처다. 같은 규칙서와 UI를 쓰는 Convex 배포판은 https://unique-boar-93.convex.site 에서 라이브로 동작한다(Convex deployment https://unique-boar-93.convex.cloud, 2027-01-01 페이지와 JS/CSS 번들 HTTP 200 확인). 이 데모의 제보 실시간은 로컬 앱의 SSE 스트림으로 시연했고 화면 라벨도 "Local engine / live"로 정확히 표기되어 있다.
- 자막 카드, 강조 테두리, 하단 우측 콜아웃, 커서와 클릭 파문, 분할 화면 라벨은 후편집 오버레이이며 앱 자체에는 없는 요소다. 카메라 줌과 이동도 후편집이다.
- 샘플 문서와 제보 별칭("open-call-watcher")은 앱에 들어 있는 합성 데이터다. 실명, 이메일, 전화번호 등 PII는 산출물에 0건이다.
- 자막은 영어 헤드라인과 한국어 보조 문장이며, 심사용 제출 시 필요하면 `build/timeline.py`의 `CAPTIONS`만 고쳐 다시 렌더하면 된다.
- 이 데모 제작 당시 외부 업로드, GitHub push, Drive 업로드, 제출은 모두 0건이었다. ClauseDiff는 이후 Convex에 배포 완료되어 라이브 앱 https://unique-boar-93.convex.site 가 HTTP 200으로 응답한다(2027-01-01 확인).

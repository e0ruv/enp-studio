# 🎛️ ENP STUDIO · 웹 보컬 DAW

브라우저(iPhone Safari/PWA · PC)에서 **실제로 소리가 나고 편집·믹스·내보내기까지 되는** 보컬 DAW.
Mirrorwon 의 보컬 스튜디오 영상을 레퍼런스로, 멀티트랙 타임라인 · 피치 편집기/AI 튠 · MIRA VOCAL AI 믹스 창 · AI 화음(위 3도) · WAV 내보내기를 모두 **100% 기기 안 Web Audio DSP** 로 돌린다.

- 라이브: `https://e0ruv.github.io/enp-studio/`
- 저장소: `e0ruv/enp-studio`
- 프론트: 순수 HTML/CSS/JS (빌드 도구 없음, GitHub Pages) — 서버·계정·업로드 없음, 모든 처리는 브라우저 안에서

![desktop](preview-desktop.png)

---

## 1. 멀티트랙 DAW 메인 화면

- 다크 틸/슬레이트 UI(`#0d1419`~`#131d24`) + 시안/민트 액센트 `#3ee8c4`, 애플 시스템 폰트 · `tabular-nums` 타임코드
- **트랜스포트 바**: 정지 / 재생·일시정지(▶ 재생 중에는 ❚❚), `00:00.00` 타임코드, BPM, 키(`A# Major / G Minor` 셀렉트), **AI 튠 · 보컬 AI 믹스 · + AI 화음(위 3도) · 데모 곡 불러오기 · WAV 내보내기**
- **트랙**: `MR` · `메인 보컬` · `화음 위 (+3도)` (생성 시 나타남) · `FX1-Reverb` · `FX2-Delay`
  - 각 트랙 Mute(`M`) / Solo(`S`) / VOL / PAN / 리버브 센드(`REV`) / 딜레이 센드(`DLY`), 실시간 레벨 미터
  - `FX1-Reverb`: 리버브 리턴 버스 (길이 `LEN` 0.6~4.0s, 컨볼버 IR은 코드로 합성)
  - `FX2-Delay`: 딜레이 리턴 버스 (`TIME` 150~700ms · `FDBK` 0~70% · 템포 딜레이)
- **입력**: `MR 올리기` / `보컬 올리기`(`input[type=file]`, mp3·m4a·wav 등) · `마이크 녹음`(MediaRecorder → decodeAudioData) · **`데모 곡`** 1클릭 로드
- 타임라인 클릭 = 재생 위치 이동(seek), 스페이스 = 재생/일시정지

### 데모 곡 (합성 보컬 + MR)
`assets/demo-vocal.mp3`, `assets/demo-mr.mp3` — Python(`tools/make_demo.py`)으로 합성한 8마디 곡
- **100 BPM · 19.2초 · A# 메이저 / G 마이너** (패드 · 베이스 · 플럭 · 드럼 + 포먼트 합성 보컬)
- 메인 보컬 **36개 음** 중 키를 벗어난 음 2개(빨강) · 아주 짧은 픽업 1개(노랑 예외) · 나머지 33개 파랑
- 일부러 살짝 어긋나게(±20~35센트) 불러서 AI 튠의 어긋남(평균 13 → 3센트)이 눈에 보인다

## 2. 피치 편집기 + AI 튠

![pitch](preview-pitch.png)

- 배경 옅은 **파형 실루엣** + **세로 비트/16분음표 그리드**(마디 번호 · BPM 연동) + **가로 반음 피아노롤**(스케일 안 행은 파란 밴드, 왼쪽에 `C4 · B3 · A#3 …` 음이름)
- 실제 보컬 AudioBuffer를 **FFT 자기상관 기반 YIN** 으로 10ms 프레임마다 피치 감지 → 음정 곡선(흰 실선, 비브라토까지)과 **노트 박스** 추출
  - 🔵 **파란 박스 = 현재 키에 맞는 음** · 🔴 **빨간 음 = 키에서 벗어난 음** · 🟡 **노란 박스 = 직접 고정/예외 음** (짧은 픽업 · 사용자가 그린/고정한 음)
  - 박스 안 진한 부분 = 몸통(머리·꼬리를 뺀 구간), 오른쪽 아래에 어긋남(`+31c`) 표시
- **AI 튠** (모달, 레퍼런스 frame_10 스타일)
  - 옵션: 튠할 트랙(메인 보컬) · **키 자동/직접 선택** · **세기(약함 55% / 보통 85% / 강함 100%)** · "스케일 밖 음도 알아서" 토글
  - **머리(앞 음에서 넘어오는 곳 / 꺾이는 곳) · 몸통 · 꼬리(꺾는 음 / 끝음)** 로 나눠 **몸통만 스케일 정음으로** 붙이고, 비브라토는 기준을 옮겨 그대로, 머리·꼬리는 흐름을 남김
  - 결과 리포트: 보정한 음 수 · 평균 어긋남(전→후 센트) · 이미 맞는 음 · 일부러 그런 음(짧은 음 등) · 직접 고정 박스 · 스케일 밖이라 그대로 둔 음
  - 버튼: **옵션 바꿔서 다시 · 되돌리기 (Ctrl+Z) · 닫기**
- **그리기 모드** (`✎ 그리기` → 헤더에 `그리는 중` 배지): 마우스/터치로 피치 곡선을 직접 그림 → 바이브레이션까지 그대로 적용되고 해당 구간이 **노란 박스(직접 고정)** 가 됨. AI 튠을 다시 돌려도 노란 박스는 안 건드림
- 노트 **두 번 클릭** = 그 음만 원래대로 · **Ctrl/⌘+Z** = 되돌리기(최대 40단계) · **Escape** = 닫기
- **실제 피치 시프트**: 프레임별 ratio로 **TD-PSOLA**(피치 마크 + Hann 그레인 OLA, 포먼트 유지 · 길이 유지) → 보정된 AudioBuffer를 재생과 WAV 내보내기에 그대로 사용

## 3. MIRA VOCAL AI — 보컬 AI 믹스 창

![mixer](preview-mixer.png)

- 다크 브라운/블랙 + 오렌지·코퍼 액센트(`#ff6b4a`, `#f59e0b`)의 독립 창 (트랜스포트의 `보컬 AI 믹스`)
- **원형 3초 소리 분석 다이얼**: 클릭하면 가장 큰 3초 구간의 스펙트럼·크레스트를 분석하며 0→100% 진행 → 6밴드 EQ·컴프·새츄레이션·디에서·노브를 자동 세팅(결과 요약 표시). `초기화` = R&B 기본값
- **실시간 IN / OUT 미터** (세그먼트 바 + dB, 분석 중에도 애니메이션)
- **6밴드 EQ 그래프**: `HPF · LOW · MUD · MID · PRES · AIR` 칩 토글 + 그래프 위 포인트 드래그(세로=게인, 가로=주파수, HPF는 주파수) → 실제 **BiquadFilterNode 체인**(highpass → lowshelf → peaking×3 → highshelf + 톤 로우/하이 셀프)에 반영, 그래프 곡선은 `getFrequencyResponse` 로 실제 응답 계산
- **DE-ESS / COMP / SAT-OUT** 모듈: 토글 스위치 + 노브
  - DE-ESS: 5.2kHz 분리 → 고역만 `DynamicsCompressorNode` 로 눌러 합성(진짜 동적 디에서)
  - COMP: `DynamicsCompressorNode` threshold/ratio/makeup
  - SAT/OUT: `WaveShaperNode`(tanh 드라이브 커브, 4x 오버샘플) 병렬 새츄레이션
- **스타일 프리셋**: `팝 · R&B · 힙합 · 발라드 · 락`
- 하단 **노브 6개**: `EQ · 톤 · 디테일 · 따뜻함 · 새츄레이션 · 펀치` (세로 드래그 / 키보드 ↑↓ / 더블클릭=기본값) — 모두 실시간 Web Audio 파라미터에 연동
- 창을 닫아도 세팅은 계속 적용됨

## 4. AI 화음 (`+ AI 화음(위 3도)`)

- 현재 키 스케일 기준 **다이어트 3도 위**(다음 두 번째 음계음 = +3~4반음)로 메인 보컬(보정본)을 PSOLA 피치 시프트 → **`화음 위 (+3도)` 트랙**을 타임라인에 추가(민트색)
- 같은 엔진으로 재생·믹스·센드되고, WAV 내보내기에 포함

## 5. WAV 내보내기

- `OfflineAudioContext` 로 현재 트랙 상태(뮤트/솔로 · 볼륨 · 팬 · 센드 · 리버브 IR · 딜레이 · 보컬 체인 전체)를 그대로 렌더 → **44.1kHz 스테레오 16-bit WAV** 다운로드
- 데모 곡(19.2s) 기준 약 3.39MB (`enp-studio-mix.wav`)

## 6. 모바일(iPhone) · PWA

- `viewport-fit=cover`, safe-area, `manifest.webmanifest`, SVG/PNG 앱 아이콘(192/512/maskable/apple-touch 180), 서비스 워커(오프라인 셸)
- 캔버스는 Pointer Events + `touch-action:none`, 모든 버튼에서 AudioContext 언락/resume
- ⚠️ 아이폰은 **측면 무음 스위치가 켜져 있으면** Web Audio 소리가 나지 않음 — 벨소리 모드로

---

## 파일 구조

```
index.html            화면 (DAW · 피치 편집기 · AI 튠 모달 · MIRA 믹스 창)
css/app.css           다크 틸 DAW + MIRA 브라운 테마 · 반응형
js/dsp.js             FFT · YIN 피치 감지 · 키 분석 · 노트 분리 · AI 튠 · PSOLA · 화음 · 3초 분석 · WAV 인코딩
js/audio.js           Web Audio 엔진(멀티트랙 · 보컬 체인 · 리버브/딜레이 버스 · 미터 · OfflineAudioContext 내보내기)
js/pitch.js           피치 편집기 캔버스(파형 · 그리드 · 박스 · 곡선 · 직접 그리기)
js/mixer.js           MIRA VOCAL AI 창(다이얼 · EQ 그래프 · 모듈 · 프리셋 · 노브 · 미터)
js/app.js             글루(트랜스포트 · 타임라인 · 업로드/녹음 · AI 튠 모달 · 화음 · 내보내기 · 되돌리기)
assets/               데모 곡 (demo-vocal.mp3, demo-mr.mp3)
icons/                SVG · PNG 아이콘
tools/make_demo.py    데모 곡 합성기 (numpy/scipy + ffmpeg)
tools/make_icons.py   아이콘 PNG 렌더
work/e2e.py           Playwright E2E 검증 (로컬/라이브)
preview-*.png         검증 스크린샷
sw.js                 서비스 워커
```

## 로컬 실행 · 검증

```bash
cd enp-studio && python3 -m http.server 8181        # http://127.0.0.1:8181/
python3 work/e2e.py                                 # 로컬 E2E
python3 work/e2e.py https://e0ruv.github.io/enp-studio/ --shots   # 라이브 E2E
```

E2E가 확인하는 것: 데모 로드(36음 · 키 A# Major · 빨강 2 · 노랑 1) → 재생/일시정지/정지(레벨) → AI 튠(평균 어긋남 13→3센트, 보정 버퍼 YIN 재검증) → 노트 두 번 클릭 되돌리기 → 그리기 모드 스트로크(노란 박스) → Ctrl+Z → MIRA 3초 분석(파라미터 변화) → 프리셋·밴드 토글·EQ 드래그·초기화 → AI 화음 트랙 생성·재생 → WAV 내보내기(스테레오 44.1kHz 19.2s) → 모바일(390×844) 전체 플로우 · 파일 업로드 · 마이크 녹음(fake device) · 콘솔 에러 0건.

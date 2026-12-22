# OT_Feed — MT5 (OANDA) үнийг ботод дамжуулах EA

**Зорилго:** paper бот, Telegram дохио, апп болон dashboard-ын chart бүгд таны MT5 (OANDA Global) дансны **bid** үнийг ашиглана. Энэ нь TradingView-ийн `OANDA:XAUUSD` chart-тай ижил үнэ. MT5 унтарсан үед бот **Twelve Data** руу автоматаар шилжинэ.

EA **арилжаа хийхгүй**, зөвхөн үнэ илгээнэ. Дохиогоор арилжаалах EA нь тусдаа `OT_Bridge.mq5`.

## Хэрхэн ажилладаг вэ

```
MT5 (OANDA bid) ──1м лаа хаагдах бүрт──▶ GitHub API: workflow_dispatch (input "mt5" = лаа)
                                            │
                                            ▼
                         OT Telegram bot run (~30 сек) → paper, дохио, bars.json
cron-job.org (2 мин) ───────────────────────┘  (MT5 ирэхгүй бол Twelve Data)
```

- Илгээлт бүрт хүрээ бүрийн (1м, 5м, 15м, 30м, 1ц, 4ц, 1ө) **сүүлийн 30 хаагдсан лаа** явна. Мөн нэг хүрээний **700 лааны түүх** ээлжилж илгээгддэг. Эхний ~7 минутад бүх хүрээний түүх бүрдэнэ. Түүх дутуу хүрээнд тэр хооронд Twelve Data ашиглагдана.
- Бот лааг өөрийн state-д хадгална (1м = 1500, бусад = 1100 лаа).
- MT5-ийн сүүлийн илгээлт **3 минутаас хуучин** бол (зах хаалттай үеэс бусад үед) бот Twelve Data руу шилжинэ. MT5 ↔ Twelve Data хооронд шилжихэд нээлттэй paper арилжаа хаагдахгүй.
- MT5 ажиллаж байхад Twelve Data-гийн хүсэлт зарцуулагдахгүй, өдрийн 800 лимит хэмнэгдэнэ.
- Цаг: OANDA-гийн сервер цаг = Нью-Йорк + 7 цаг. Бот зуны цагийн шилжилтийг тооцож UTC руу хөрвүүлнэ.
- Хоцролт: лаа хаагдсанаас хойш ойролцоогоор 30–60 секунд.

## Тохируулах (нэг удаа)

1. **Token.** cron-job.org-д хэрэглэж буй fine-grained token-оо дахин ашиглаж болно (зөвхөн `s-trader-app`, **Actions: Read and write**). Шинээр үүсгэх бол github.com/settings/personal-access-tokens хаягаар орно. Token-ыг чатад бүү бич.
2. **WebRequest зөвшөөрөл.** MT5 → **Tools → Options → Expert Advisors** → ✅ *Allow WebRequest for listed URL* → `https://api.github.com` нэмээд OK дарна.
3. **Compile.** `OT_Feed.mq5`-г `MQL5\Experts\` хавтас руу хуулна (File → Open Data Folder). MetaEditor-оор нээж **Compile (F7)** дарна. Алдаа гарвал тэр мөрийг хуулж ирүүлээрэй.
4. **Асаах.** **XAUUSD** chart нээнэ (хүрээ хамаагүй). Navigator → Expert Advisors → **OT_Feed**-г chart руу чирнэ. *Inputs* хэсэгт:
   - `InpToken` = token
   - бусад нь хэвээрээ (`InpSymbol` хоосон = chart-ын symbol)
5. Chart-ын зүүн дээд буланд **"✓ OK"** гарч, GitHub → Actions-д шинэ run гарвал болсон. Run-ий логт `MT5 feed: … лаа ирлээ` гэсэн мөр гарна.

MT5-ийн терминал (компьютер эсвэл VPS) асаалттай байх хугацаанд ажиллана. Хаагдвал бот 3 минутын дараа Twelve Data руу шилжинэ.

## Алдаа

| Chart дээрх бичиг | Шийдэл |
|---|---|
| WebRequest зөвшөөрөгдөөгүй (4014) | 2-р алхамыг хийнэ: `https://api.github.com` |
| HTTP 401 | Token буруу эсвэл хугацаа дууссан (одоогийнх 2027-01-20-нд дуусна) |
| HTTP 403 / 404 | Token-д s-trader-app репо эсвэл **Actions: Read and write** эрх алга |
| HTTP 422 | `main` branch дээр энэ PR merge хийгдээгүй (workflow-д `mt5` input алга) |

## Тохиргоо (Inputs)

| Нэр | Анхны утга | Тайлбар |
|---|---|---|
| `InpToken` | — | GitHub token (заавал) |
| `InpRepo` | `umtdssurgalt-boop/s-trader-app` | Репо |
| `InpWorkflow` | `ot-telegram-bot.yml` | Ботын workflow |
| `InpRef` | `main` | Branch |
| `InpSymbol` | хоосон | Алтны symbol (хоосон = chart-ынх) |
| `InpLive` | 30 | Илгээлт бүрт хүрээ бүрийн сүүлийн лаа |
| `InpHist` | 700 | Ээлжилж илгээх түүхийн лаа (нийт ≤ 60 000 тэмдэгт байлгахаар автоматаар багасгана) |
| `InpPush` | false | Алдаа 3 удаа давтагдвал MT5 утасны апп руу push |

GitHub-д `BOT_SOURCE` = `mt5` гэж тохируулбал бот зөвхөн MT5-ийн үнийг ашиглана (MT5 унтарвал Twelve Data). Анхны утга `auto` нь мөн MT5-ийг түрүүлж ашигладаг.

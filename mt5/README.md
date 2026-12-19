# OT Bridge — ботын OT дохиог MT5 дээр автоматаар арилжаалах

```
Бот (GitHub Actions, 5 мин тутам)  ──►  price-data/signals.csv  ──►  MT5 EA (OT_Bridge.mq5, 60 сек тутам)  ──►  DEMO данс
```

**Бот** OT setup-ыг аппын яг ижил кодоор олж, `signals.csv` файлд бичнэ. **EA** түүнийг уншиж:

| Юу болох | EA юу хийх |
|---|---|
| OT setup бэлэн (pullback 1-д хүрээгүй) | 1-ийн цэгт **3 limit** захиалга (тус бүр ⅓ lot): TP1 · TP2 · TP3, SL = Ш0 |
| Pullback гүнзгийрч TP3 өөрчлөгдвөл (TP1-ээс өмнө) | TP-г шинэчилнэ |
| 1-р хэсэг TP1-ээр хаагдвал | үлдсэн 2 хэсгийн SL → **entry** (эрсдэлгүй) |
| 2-р хэсэг TP2-оор хаагдвал | 3-р хэсгийн SL → **TP1** |
| Setup хүчингүй / Ш2 эвдэрсэн (missed) / мэдээ ойртсон / амралтын өдөр | хүлээгдэж буй limit-ийг цуцална |
| Бот 20 мин шинэчлэгдэхгүй (интернэт, GitHub) | limit-ийг цуцалж, шинэ оролт хийхгүй |
| Өдрийн алдагдал −3% | бүгдийг хааж, маргааш хүртэл зогсоно |
| Kill-switch | бүгдийг цуцалж (анхдагчаар позицийг ч хааж) зогсоно |

Paper ботоос ялгаатай нь EA одоогоор **зөвхөн 1-ийн цэгт** ордог (номын дүрэм). Paper-ийн 3 хувааж оролт (эргэлт · Entry Zone · 1) MT5-д хараахан ороогүй.

## Тохируулах алхам

### 1. DEMO данс нээх
- MT5 → **File → Open an Account** → брокероо (жишээ нь *OANDA Global Markets*) хайгаад **Open a demo account**.
- Данс **Hedging** төрлийн байх ёстой (3 хэсэг тус тусдаа TP-тэй). Netting бол EA асахгүй, анхааруулга гаргана.
- Market Watch дээр алтны symbol-ын нэрийг хар (`XAUUSD`, `XAUUSD.sml`, `GOLD` гэх мэт).

### 2. 24/7 ажиллах газар (VPS)
Компьютер унтарвал EA зогсоно. Хамгийн хялбар нь:
- **MQL5 Virtual Hosting** (MT5 дотроос, ~$10–15/сар): Navigator → данс дээр баруун товч → **Register a Virtual Server**. EA-г chart дээр тохируулсны дараа **Migrate** хийнэ — EA, тохиргоо, WebRequest-ийн зөвшөөрөл хамт шилжинэ.
- Эсвэл Windows VPS (Contabo, Vultr, ForexVPS гэх мэт) түрээслээд MT5-аа тэнд суулгана.

Эхний хэдэн өдөр өөрийн компьютер дээр туршиж болно.

### 3. EA суулгах
1. MT5 → **File → Open Data Folder** → `MQL5\Experts\` хавтаст `OT_Bridge.mq5` файлыг хуулна.
2. MT5 дээр **F4** (MetaEditor) → `OT_Bridge.mq5`-ийг нээгээд **Compile (F7)**. "0 errors" гарах ёстой. Алдаа гарвал мөрийг нь хуулж Claude-д илгээ.
3. **Tools → Options → Expert Advisors**:
   - ✅ *Allow algorithmic trading*
   - ✅ *Allow WebRequest for listed URL* → `https://raw.githubusercontent.com` нэмнэ.
4. Алтны **M1** chart нээгээд Navigator-оос **OT_Bridge**-ийг chart руу чирнэ → *Common* табад ✅ *Allow Algo Trading* → **Inputs** (доор) → OK.
5. Toolbar дээрх **Algo Trading** товч ногоон байх ёстой. Chart-ын зүүн дээд буланд төлөв харагдана:
   `Төлөв: ✅ Ажиллаж байна · Дохио: ... · N setup`.

### 4. Inputs (гол тохиргоо)
| Нэр | Анхдагч | Тайлбар |
|---|---|---|
| `InpSymbol` | (chart) | Брокерын алтны symbol |
| `InpLot` | 0.01 | Нэг хэсгийн lot → нийт 0.03 |
| `InpRiskPct` | 0 | >0 бол lot-ыг SL эрсдэлээр (данс × %) тооцно |
| `InpMaxLot` | 0.05 | Нэг хэсгийн дээд lot (хамгаалалт) |
| `InpMaxSetups` | 2 | Нэг дор нээлттэй setup |
| `InpTFs` | (бүгд) | Ж: `15m,30m` |
| `InpMinSL` | 1.0 | Entry↔SL $1-ээс бага setup-ыг алгасна (spread-д идэгдэнэ) |
| `InpOffset` | 0 | Брокерын үнэ ботын үнээс зөрвөл (chart дээрх "зөрүү"-г хар) |
| `InpDailyLossPct` | 3 | Өдрийн алдагдлын хязгаар % |
| `InpKill` / `InpKillClose` | false / true | Гар kill-switch |
| `InpAllowReal` | false | REAL данс дээр ажиллахыг хориглоно |
| `InpPush` | true | MT5 утасны апп руу мэдэгдэл (Tools → Options → Notifications → MetaQuotes ID) |

### 5. Kill-switch (3 арга)
1. **Утаснаас / хаанаас ч:** GitHub → repo → Settings → Secrets and variables → Actions → **Variables** → `MT5_KILL` = `1` (дараагийн бот run-аас, ≤10 мин). Буцаах: `0` эсвэл устгах.
2. **MT5 дээр шууд:** **F3** (Global Variables) → **Add** → нэр `OT_KILL`, утга `1`.
3. EA-ийн inputs → `InpKill = true`.

### 6. Ботын тохиргоо (GitHub Variables)
| Variable | Анхдагч | Тайлбар |
|---|---|---|
| `MT5_TFS` | `15m,30m,1h` | MT5-д илгээх хүрээ (1м-ийг судалгаагаар алдагдалтай гэж гарсан, 5 мин тутмын бот 1м/5м-д хэт удаан) |
| `MT5_KILL` | `0` | Алсын kill-switch |
| `MT5_ENABLED` | асаалттай | `0` = signals.csv бичихгүй |
| `MT5_EXP_MIN` | 20 | Захиалгын хүчинтэй хугацаа (бот шинэчлэхгүй бол EA цуцална) |

Файлыг шалгах: <https://raw.githubusercontent.com/umtdssurgalt-boop/s-trader-app/price-data/signals.csv>

## Хурдасгах (заавал биш)
GitHub-аар дамжихад дохио 5–10 мин хоцорно (15м+ хүрээнд хангалттай). VPS дээр Node.js суулгаад
`MT5_FILE="%APPDATA%\MetaQuotes\Terminal\Common\Files\signals.csv" node bot/bot.js --loop` ажиллуулж,
EA-ийн `InpUrl = file:signals.csv` болговол 60 секундэд шинэчлэгдэнэ.

## Анхаарах
- Эхлээд **DEMO** дээр хэдэн долоо хоног ажиллуулж, paper данстай харьцуулна. Өнгөрсөн үр дүн ирээдүйн баталгаа биш.
- Ботын үнэ (Twelve Data XAU/USD) брокерын үнээс ~$0.2–0.5 зөрж болно → `InpOffset`.
- Бот 5 мин тутам ажилладаг тул маш хурдан pullback-д limit амжиж тавигдахгүй байж болно. Тэр үед EA entry-ээс $0.5 дотор байвал market-аар ордог (`InpLate`, `InpMaxSlip`).

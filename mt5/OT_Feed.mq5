//+------------------------------------------------------------------+
//|                                                    OT_Feed.mq5   |
//|  S Trader — MT5 (OANDA) bid лааг ботод дамжуулагч                 |
//|                                                                  |
//|  1м лаа хаагдах бүрт энэ EA ботын GitHub Actions workflow-ийг     |
//|  (ot-telegram-bot.yml) өөрийн XAUUSD bid лаатай нь дуудна. Бот   |
//|  ингэснээр TradingView-ийн OANDA:XAUUSD-тэй яг ижил үнээр paper  |
//|  арилжаа, Telegram дохио, апп/dashboard-ын chart-ыг гаргана.     |
//|  MT5 унтарсан үед бот автоматаар Twelve Data руу шилжинэ.        |
//|                                                                  |
//|  Тохиргоо (mt5/README.md → "OT_Feed"):                            |
//|   1. Tools → Options → Expert Advisors → "Allow WebRequest for    |
//|      listed URL" → https://api.github.com нэмнэ.                 |
//|   2. InpToken = GitHub fine-grained token (зөвхөн s-trader-app,   |
//|      Actions: Read and write) — cron-job.org-д хэрэглэсэн token.  |
//|   3. XAUUSD chart (ямар ч хүрээ) дээр EA-г чирж тавина.           |
//|  Арилжаа огт хийхгүй — зөвхөн үнэ илгээнэ.                        |
//+------------------------------------------------------------------+
#property copyright "S Trader"
#property version   "1.00"
#property description "MT5-ийн XAUUSD bid лааг S Trader бот руу (GitHub Actions) илгээнэ. Арилжаа хийхгүй."
#property description "Tools → Options → Expert Advisors → Allow WebRequest: https://api.github.com"

input group "GitHub"
input string InpToken    = "";                                // GitHub token (Actions: Read and write)
input string InpRepo     = "umtdssurgalt-boop/s-trader-app";  // Репо
input string InpWorkflow = "ot-telegram-bot.yml";             // Ботын workflow файл
input string InpRef      = "main";                            // Branch

input group "Өгөгдөл"
input string InpSymbol   = "";     // Алтны symbol (хоосон = энэ chart-ын symbol)
input int    InpLive     = 30;     // Илгээлт бүрт хүрээ бүрийн сүүлийн хэдэн лаа
input int    InpHist     = 700;    // Ээлжилж илгээх түүхийн лааны тоо (нэг удаад нэг хүрээ)
input bool   InpPush     = false;  // Алдаа гарвал MT5 утасны апп руу push мэдэгдэл

const string          TFN[7] = {"1m", "5m", "15m", "30m", "1h", "4h", "1d"};
const ENUM_TIMEFRAMES TFP[7] = {PERIOD_M1, PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1, PERIOD_H4, PERIOD_D1};

string   gSym, gTok;
datetime gLastBar = 0;     // амжилттай илгээсэн сүүлийн 1м лааны нээлт
datetime gNextTry = 0;     // алдааны дараа дахин оролдох цаг
int      gHist    = 0;     // энэ удаа түүхийг нь илгээх хүрээ (0..6 ээлжилнэ)
int      gFails   = 0, gSent = 0;
string   gStatus  = "эхэлж байна…";
datetime gOkAt    = 0;

string Clean(string s)
  {
   StringTrimLeft(s); StringTrimRight(s);
   StringReplace(s, "\"", ""); StringReplace(s, "'", "");
   if(StringFind(s, "Bearer ") == 0) s = StringSubstr(s, 7);
   StringTrimLeft(s);
   return s;
  }

// CSV-д таслал, цэг таслал, хашилт орохгүй байх
string Safe(string s)
  {
   StringReplace(s, ",", " "); StringReplace(s, ";", " ");
   StringReplace(s, "\"", ""); StringReplace(s, "\\", "/");
   return s;
  }

void Show()
  {
   Comment("S Trader OT_Feed · ", gSym, "\n",
           "Илгээсэн: ", gSent, (gOkAt > 0 ? " · сүүлд " + TimeToString(gOkAt, TIME_MINUTES | TIME_SECONDS) : ""), "\n",
           gStatus);
  }

int OnInit()
  {
   gSym = InpSymbol == "" ? _Symbol : InpSymbol;
   gTok = Clean(InpToken);
   if(!SymbolSelect(gSym, true))
     { Alert("OT_Feed: symbol олдсонгүй: ", gSym); return INIT_PARAMETERS_INCORRECT; }
   if(gTok == "")
     { Alert("OT_Feed: InpToken (GitHub token) хоосон байна"); return INIT_PARAMETERS_INCORRECT; }
   if(MQLInfoInteger(MQL_TESTER))
     { Print("OT_Feed: Strategy Tester дээр WebRequest ажиллахгүй"); return INIT_FAILED; }
   EventSetTimer(5);
   Show();
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason) { EventKillTimer(); Comment(""); }

// Нэг илгээлтийн CSV (мөрүүдийг ';'-ээр холбоно). hist = түүхийн лааны тоо.
string Build(int hist)
  {
   const int dg = (int)SymbolInfoInteger(gSym, SYMBOL_DIGITS);
   const datetime gmt = TimeGMT();
   long off = (long)(TimeTradeServer() - gmt);
   off = (long)MathRound(off / 900.0) * 900;   // сервер − GMT (15 мин-ээр бөөрөнхийлнө)
   string s = "V,1," + IntegerToString((long)gmt) + "," + IntegerToString(off) + "," + Safe(gSym) + "," +
              DoubleToString(SymbolInfoDouble(gSym, SYMBOL_BID), dg) + "," +
              DoubleToString(SymbolInfoDouble(gSym, SYMBOL_ASK), dg) + "," +
              Safe(AccountInfoString(ACCOUNT_SERVER));
   MqlRates r[];
   for(int i = 0; i < 7; i++)
     {
      const int n = i == gHist ? MathMax(hist, InpLive) : InpLive;
      // shift 1 = хамгийн сүүлийн ХААГДСАН лаа; массив хуучнаас шинэ рүү
      const int got = CopyRates(gSym, TFP[i], 1, n, r);
      for(int j = 0; j < got; j++)
         s += ";B," + TFN[i] + "," + IntegerToString((long)r[j].time) + "," +
              DoubleToString(r[j].open, dg) + "," + DoubleToString(r[j].high, dg) + "," +
              DoubleToString(r[j].low, dg) + "," + DoubleToString(r[j].close, dg);
     }
   return s + ";END";
  }

// GitHub workflow_dispatch. Амжилт = HTTP 204.
bool Dispatch(const string csv)
  {
   const string url = "https://api.github.com/repos/" + InpRepo + "/actions/workflows/" + InpWorkflow + "/dispatches";
   const string body = "{\"ref\":\"" + InpRef + "\",\"inputs\":{\"mt5\":\"" + csv + "\"}}";
   const string hdr = "Authorization: Bearer " + gTok + "\r\n" +
                      "Accept: application/vnd.github+json\r\n" +
                      "X-GitHub-Api-Version: 2022-11-28\r\n" +
                      "Content-Type: application/json\r\n" +
                      "User-Agent: S-Trader-OT-Feed\r\n";
   char data[], res[]; string rh;
   const int n = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(data, n - 1);   // төгсгөлийн 0 байтыг хасна
   ResetLastError();
   const int code = WebRequest("POST", url, hdr, 20000, data, res, rh);
   if(code == 204) return true;
   string msg;
   if(code == -1)
     {
      const int e = GetLastError();
      msg = e == 4014 ? "WebRequest зөвшөөрөгдөөгүй: Tools → Options → Expert Advisors → https://api.github.com нэмнэ үү"
                      : "WebRequest алдаа " + IntegerToString(e) + " (интернэт?)";
     }
   else
     {
      const string txt = StringSubstr(CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8), 0, 160);
      msg = code == 401 ? "HTTP 401: token буруу эсвэл хугацаа дууссан"
          : code == 403 ? "HTTP 403: token-д Actions: Read and write эрх алга (эсвэл лимит)"
          : code == 404 ? "HTTP 404: репо/workflow олдсонгүй эсвэл token энэ репод эрхгүй"
          : code == 422 ? "HTTP 422: workflow-д 'mt5' input алга (main branch шинэчлэгдээгүй?) " + txt
          : "HTTP " + IntegerToString(code) + " " + txt;
     }
   gStatus = "⚠️ " + msg;
   Print("OT_Feed: ", msg);
   if(InpPush && gFails == 2) SendNotification("S Trader OT_Feed: " + msg);
   return false;
  }

void OnTimer()
  {
   const datetime b = iTime(gSym, PERIOD_M1, 0);
   if(b == 0) return;                                   // түүх ачаалагдаагүй
   if(b == gLastBar) return;                            // шинэ 1м лаа хаагдаагүй
   if(gNextTry && TimeLocal() < gNextTry) return;       // алдааны дараа түр хүлээнэ
   int hist = InpHist;
   string csv = Build(hist);
   // GitHub-ийн input дээд тал нь 65 535 тэмдэгт
   while(StringLen(csv) > 60000 && hist > 100) { hist -= 100; csv = Build(hist); }
   if(Dispatch(csv))
     {
      gLastBar = b; gNextTry = 0; gFails = 0; gSent++; gOkAt = TimeLocal();
      gStatus = "✓ OK · дараагийн түүх: " + TFN[(gHist + 1) % 7] + " · " + IntegerToString(StringLen(csv) / 1024) + " KB";
      gHist = (gHist + 1) % 7;
     }
   else
     {
      gFails++;
      gNextTry = TimeLocal() + 15 * MathMin(gFails, 8);   // 15 с … 2 мин
     }
   Show();
  }
//+------------------------------------------------------------------+

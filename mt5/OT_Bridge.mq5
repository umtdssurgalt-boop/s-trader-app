//+------------------------------------------------------------------+
//| OT_Bridge.mq5 — S Trader OT бот → MetaTrader 5                   |
//|                                                                  |
//| Бот (GitHub Actions, 5 мин тутам) price-data branch-д            |
//| signals.csv бичнэ. Энэ EA түүнийг минут тутам уншиж:             |
//|  • Хүлээгдэж буй OT setup → 1-ийн цэгт 3 limit захиалга          |
//|    (тус бүр TP1 / TP2 / TP3), SL = Ш0                            |
//|  • TP1 хүрвэл үлдсэн хоёрын SL → entry, TP2 хүрвэл SL → TP1      |
//|  • Setup жагсаалтаас гарвал / Ш2 эвдэрвэл / хуучирвал limit цуцлана|
//|  • Өдрийн алдагдлын хязгаар, kill-switch (3 эх үүсвэр)            |
//| Зөвхөн hedging данс. Анхдагчаар зөвхөн DEMO данс дээр ажиллана.  |
//+------------------------------------------------------------------+
#property copyright "S Trader"
#property version   "1.00"
#property description "OT (Ochiroo's Theory) бот дохиог MT5 дээр автоматаар арилжаална."
#property description "Tools → Options → Expert Advisors → Allow WebRequest: https://raw.githubusercontent.com"

#include <Trade\Trade.mqh>

input group "Дохионы эх үүсвэр"
input string InpUrl       = "https://raw.githubusercontent.com/umtdssurgalt-boop/s-trader-app/price-data/signals.csv"; // URL, эсвэл file:signals.csv (Common\Files)
input int    InpPollSec   = 60;     // Хэдэн секунд тутам татах
input int    InpStaleMin  = 20;     // Файл ийм олон минут шинэчлэгдэхгүй бол limit цуцлах, шинэ оролт хийхгүй

input group "Арилжаа"
input string InpSymbol    = "";     // Брокерын алтны symbol (хоосон = энэ chart-ын symbol)
input double InpLot       = 0.01;   // Нэг хэсгийн lot (нийт = ×3)
input double InpRiskPct   = 0;      // >0 бол нийт SL эрсдэл = данс × % (InpLot-ыг үл тооно)
input double InpMaxLot    = 0.05;   // Нэг хэсгийн lot-ын дээд хязгаар (хамгаалалт)
input int    InpMaxSetups = 2;      // Нэг дор нээлттэй setup-ын тоо (setup бүр 3 хэсэг)
input string InpTFs       = "";     // Зөвхөн эдгээр хүрээ, ж: 15m,30m (хоосон = ботын бүгд)
input double InpMinSL     = 1.0;    // Entry↔SL хамгийн бага зай ($) — жижиг setup-ыг алгасна
input double InpOffset    = 0;      // Брокерын үнэ − ботын үнэ ($), бүх түвшинд нэмэгдэнэ
input bool   InpLate      = true;   // Entry идэвхжсэн боловч limit тавьж амжаагүй бол market-аар орох
input double InpMaxSlip   = 0.5;    // Market оролтод entry-ээс зөвшөөрөх зай ($)

input group "Хамгаалалт"
input double InpDailyLossPct = 3;   // Өдрийн алдагдлын хязгаар (% өдрийн эхний данс), 0 = унтраах
input bool   InpKill      = false;  // Kill-switch: true = бүх limit цуцлах, шинэ оролт хийхгүй
input bool   InpKillClose = true;   // Kill идэвхжихэд нээлттэй позицийг мөн хаах
input bool   InpAllowReal = false;  // Бодит (real) данс дээр ажиллахыг зөвшөөрөх

input group "Бусад"
input long   InpMagic     = 20261219; // Magic number
input bool   InpPush      = true;     // MT5 утасны апп руу push мэдэгдэл (Options → Notifications)

struct Sig
  {
   string            id;
   int               dir;
   string            tf;
   string            st;
   double            en, sl, tp1, tp2, tp3, d2, c0;
   long              exp;
   int               pre, hit;
   string            mdl;
  };

Sig      S[];
int      SN = 0;
long     gT = 0;              // файлын үүсгэсэн цаг (ms, UTC)
bool     gRemoteKill = false;
double   gPx = 0;
long     gPxT = 0;
string   gSrc = "";
datetime gLastOk = 0;         // сүүлд амжилттай татсан (terminal local)
datetime gLastPoll = 0;
string   gLastErr = "";
string   gHaltDay = "";
bool     gKillNoted = false;
string   SYM;
CTrade   trade;

//+------------------------------------------------------------------+
void Note(const string msg)
  {
   Print(msg);
   if(InpPush && !MQLInfoInteger(MQL_TESTER))
      SendNotification(StringSubstr("OT " + SYM + ": " + msg, 0, 255));
  }

double Pt()   { return SymbolInfoDouble(SYM, SYMBOL_POINT); }
double Tick() { double t = SymbolInfoDouble(SYM, SYMBOL_TRADE_TICK_SIZE); return t > 0 ? t : Pt(); }
double Tol()  { return 2 * Tick(); }
double StopsDist() { return (double)(SymbolInfoInteger(SYM, SYMBOL_TRADE_STOPS_LEVEL) + 2) * Pt(); }

double NP(const double p)
  {
   const double ts = Tick();
   return NormalizeDouble(MathRound(p / ts) * ts, (int)SymbolInfoInteger(SYM, SYMBOL_DIGITS));
  }

double NV(double v)
  {
   const double step = SymbolInfoDouble(SYM, SYMBOL_VOLUME_STEP);
   const double mn = SymbolInfoDouble(SYM, SYMBOL_VOLUME_MIN), mx = SymbolInfoDouble(SYM, SYMBOL_VOLUME_MAX);
   if(step > 0)
      v = MathFloor(v / step + 1e-9) * step;
   v = MathMax(mn, MathMin(MathMin(mx, InpMaxLot), v));
   return NormalizeDouble(v, 2);
  }

// dir чиглэлд илүү хамгаалалттай SL (BUY = их, SELL = бага); 0 = SL байхгүй
double Better(const int dir, const double cur, const double nw)
  {
   if(cur == 0)
      return nw;
   return dir > 0 ? MathMax(cur, nw) : MathMin(cur, nw);
  }

bool TfOk(const string tf)
  {
   if(InpTFs == "")
      return true;
   string a = "," + InpTFs + ",";
   StringReplace(a, " ", "");
   return StringFind(a, "," + tf + ",") >= 0;
  }

// Тайлбар: "OT <id>.<хэсэг>"
string Cmt(const string id, const int leg) { return "OT " + id + "." + IntegerToString(leg); }
bool ParseCmt(const string c, string &id, int &leg)
  {
   const int L = StringLen(c);
   if(L < 7 || StringSubstr(c, 0, 3) != "OT " || StringGetCharacter(c, L - 2) != '.')
      return false;
   id = StringSubstr(c, 3, L - 5);
   leg = (int)StringToInteger(StringSubstr(c, L - 1, 1));
   return leg >= 1 && leg <= 3;
  }

int FindSig(const string id)
  {
   for(int i = 0; i < SN; i++)
      if(S[i].id == id)
         return i;
   return -1;
  }

//+------------------------------------------------------------------+
//| Татах + задлах                                                   |
//+------------------------------------------------------------------+
bool Fetch(string &txt)
  {
   char res[];
   if(StringFind(InpUrl, "file:") == 0)
     {
      const string nm = StringSubstr(InpUrl, 5);
      const int h = FileOpen(nm, FILE_READ | FILE_BIN | FILE_COMMON | FILE_SHARE_READ | FILE_SHARE_WRITE);
      if(h == INVALID_HANDLE)
        { gLastErr = "файл нээгдсэнгүй: " + nm + " (" + IntegerToString(GetLastError()) + ")"; return false; }
      FileReadArray(h, res, 0, (int)FileSize(h));
      FileClose(h);
      txt = CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8);
      return true;
     }
   char data[];
   string hdr;
   const string url = InpUrl + (StringFind(InpUrl, "?") < 0 ? "?" : "&") + "t=" + IntegerToString((long)TimeLocal());
   ResetLastError();
   const int code = WebRequest("GET", url, "Cache-Control: no-cache\r\n", 15000, data, res, hdr);
   if(code == -1)
     {
      const int e = GetLastError();
      gLastErr = e == 4014 ? "WebRequest зөвшөөрөгдөөгүй: Tools → Options → Expert Advisors → https://raw.githubusercontent.com нэмнэ үү"
                 : "WebRequest алдаа " + IntegerToString(e);
      return false;
     }
   if(code != 200)
     { gLastErr = "HTTP " + IntegerToString(code); return false; }
   txt = CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8);
   return true;
  }

bool Parse(const string txt)
  {
   string L[];
   const int n = StringSplit(txt, '\n', L);
   if(n < 3)
      return false;
   Sig tmp[];
   int k = 0;
   bool v = false, end = false, kill = false;
   long T = 0, pxt = 0;
   double px = 0;
   string src = "";
   for(int i = 0; i < n; i++)
     {
      string ln = L[i];
      StringTrimLeft(ln);
      StringTrimRight(ln);
      if(ln == "")
         continue;
      string f[];
      const int m = StringSplit(ln, ';', f);
      if(m < 1)
         continue;
      if(f[0] == "V")
         v = (m >= 2 && f[1] == "1");
      else
         if(f[0] == "T" && m >= 2)
            T = StringToInteger(f[1]);
         else
            if(f[0] == "KILL" && m >= 2)
               kill = (f[1] == "1");
            else
               if(f[0] == "SRC" && m >= 2)
                  src = f[1];
               else
                  if(f[0] == "PX" && m >= 3)
                    { px = StringToDouble(f[1]); pxt = StringToInteger(f[2]); }
                  else
                     if(f[0] == "O" && m >= 16)
                       {
                        Sig s;
                        s.id  = f[1];
                        s.dir = f[2] == "B" ? 1 : -1;
                        s.tf  = f[3];
                        s.st  = f[4];
                        s.en  = StringToDouble(f[5]) + InpOffset;
                        s.sl  = StringToDouble(f[6]) + InpOffset;
                        s.tp1 = StringToDouble(f[7]) + InpOffset;
                        s.tp2 = StringToDouble(f[8]) + InpOffset;
                        s.tp3 = StringToDouble(f[9]) + InpOffset;
                        s.d2  = StringToDouble(f[10]) + InpOffset;
                        s.c0  = StringToDouble(f[11]) + InpOffset;
                        s.exp = StringToInteger(f[12]);
                        s.pre = (int)StringToInteger(f[13]);
                        s.hit = (int)StringToInteger(f[14]);
                        s.mdl = f[15];
                        if(!TfOk(s.tf) || s.id == "" || s.en <= 0)
                           continue;
                        ArrayResize(tmp, k + 1);
                        tmp[k++] = s;
                       }
                     else
                        if(f[0] == "END")
                           end = true;
     }
   if(!v || !end || T <= 0)
     { gLastErr = "файл бүрэн биш / формат буруу"; return false; }
   if(T < gT)
      return true;                      // кэшээс хуучин хувилбар ирсэн — өмнөхөөрөө үлдэнэ
   ArrayResize(S, k);
   for(int i = 0; i < k; i++)
      S[i] = tmp[i];
   SN = k;
   gT = T;
   gRemoteKill = kill;
   gPx = px;
   gPxT = pxt;
   gSrc = src;
   return true;
  }

void Poll()
  {
   gLastPoll = TimeLocal();
   string txt;
   if(Fetch(txt) && Parse(txt))
     { gLastOk = TimeLocal(); gLastErr = ""; }
   else
      Print("OT_Bridge: ", gLastErr);
  }

// Файл шинэ эсэх: татаж чадсан + бот өөрөө сүүлийн InpStaleMin минутад бичсэн
bool Fresh()
  {
   if(gLastOk == 0 || TimeLocal() - gLastOk > InpStaleMin * 60)
      return false;
   return (long)TimeGMT() * 1000 - gT <= (long)InpStaleMin * 60000;
  }

//+------------------------------------------------------------------+
//| Данс                                                             |
//+------------------------------------------------------------------+
void DayPL(double &pl, double &start)
  {
   const datetime d0 = StringToTime(TimeToString(TimeCurrent(), TIME_DATE));
   double closed = 0;
   if(HistorySelect(d0, TimeCurrent() + 3600))
      for(int i = HistoryDealsTotal() - 1; i >= 0; i--)
        {
         const ulong d = HistoryDealGetTicket(i);
         if(d == 0 || HistoryDealGetInteger(d, DEAL_MAGIC) != InpMagic)
            continue;
         closed += HistoryDealGetDouble(d, DEAL_PROFIT) + HistoryDealGetDouble(d, DEAL_SWAP)
                   + HistoryDealGetDouble(d, DEAL_COMMISSION) + HistoryDealGetDouble(d, DEAL_FEE);
        }
   double fl = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      const ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic)
         continue;
      fl += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
     }
   pl = closed + fl;
   start = AccountInfoDouble(ACCOUNT_BALANCE) - closed;
  }

int PosLegs(const string id)
  {
   int c = 0;
   string pid;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      const ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic || PositionGetString(POSITION_SYMBOL) != SYM)
         continue;
      if(ParseCmt(PositionGetString(POSITION_COMMENT), pid, leg) && pid == id)
         c++;
     }
   return c;
  }

int PendLegs(const string id)
  {
   int c = 0;
   string pid;
   int leg;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      const ulong t = OrderGetTicket(i);
      if(t == 0 || OrderGetInteger(ORDER_MAGIC) != InpMagic || OrderGetString(ORDER_SYMBOL) != SYM)
         continue;
      if(ParseCmt(OrderGetString(ORDER_COMMENT), pid, leg) && pid == id)
         c++;
     }
   return c;
  }

int ActiveSetups()
  {
   string ids[];
   int n = 0;
   string pid;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      const ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic || PositionGetString(POSITION_SYMBOL) != SYM)
         continue;
      if(!ParseCmt(PositionGetString(POSITION_COMMENT), pid, leg))
         continue;
      bool seen = false;
      for(int j = 0; j < n; j++)
         if(ids[j] == pid)
            seen = true;
      if(!seen)
        { ArrayResize(ids, n + 1); ids[n++] = pid; }
     }
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      const ulong t = OrderGetTicket(i);
      if(t == 0 || OrderGetInteger(ORDER_MAGIC) != InpMagic || OrderGetString(ORDER_SYMBOL) != SYM)
         continue;
      if(!ParseCmt(OrderGetString(ORDER_COMMENT), pid, leg))
         continue;
      bool seen = false;
      for(int j = 0; j < n; j++)
         if(ids[j] == pid)
            seen = true;
      if(!seen)
        { ArrayResize(ids, n + 1); ids[n++] = pid; }
     }
   return n;
  }

void DeleteAll(const string why)
  {
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      const ulong t = OrderGetTicket(i);
      if(t == 0 || OrderGetInteger(ORDER_MAGIC) != InpMagic || OrderGetString(ORDER_SYMBOL) != SYM)
         continue;
      if(trade.OrderDelete(t))
         Print("Limit цуцаллаа #", t, " — ", why);
     }
  }

void CloseAll(const string why)
  {
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      const ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic || PositionGetString(POSITION_SYMBOL) != SYM)
         continue;
      if(trade.PositionClose(t))
         Print("Позиц хаалаа #", t, " — ", why);
     }
  }

double LegLot(const double en, const double sl)
  {
   if(InpRiskPct <= 0)
      return NV(InpLot);
   const double tv = SymbolInfoDouble(SYM, SYMBOL_TRADE_TICK_VALUE), ts = Tick();
   const double perLot = MathAbs(en - sl) / ts * tv;            // 1 lot-ын SL алдагдал ($)
   if(perLot <= 0)
      return NV(InpLot);
   const double total = AccountInfoDouble(ACCOUNT_BALANCE) * InpRiskPct / 100.0 / perLot;
   return NV(total / 3.0);
  }

//+------------------------------------------------------------------+
//| Шинэ оролт                                                       |
//+------------------------------------------------------------------+
bool Place(const int k, const MqlTick &tk, const bool market)
  {
   Sig s = S[k];
   const double lot = LegLot(s.en, s.sl);
   double tps[3];
   tps[0] = s.tp1;
   tps[1] = s.tp2;
   tps[2] = s.tp3;
   int ok = 0;
   for(int leg = 1; leg <= 3; leg++)
     {
      const double sl = NP(s.sl), tp = NP(tps[leg - 1]), en = NP(s.en);
      const string c = Cmt(s.id, leg);
      bool r;
      if(market)
         r = s.dir > 0 ? trade.Buy(lot, SYM, 0, sl, tp, c) : trade.Sell(lot, SYM, 0, sl, tp, c);
      else
         r = s.dir > 0 ? trade.BuyLimit(lot, en, SYM, sl, tp, ORDER_TIME_GTC, 0, c)
             : trade.SellLimit(lot, en, SYM, sl, tp, ORDER_TIME_GTC, 0, c);
      const uint rc = trade.ResultRetcode();
      if(r && (rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_PLACED || rc == TRADE_RETCODE_DONE_PARTIAL))
         ok++;
      else
         Print("Захиалга амжилтгүй ", c, ": ", rc, " ", trade.ResultRetcodeDescription());
     }
   GlobalVariableSet("OTd_" + s.id, (double)TimeCurrent());   // нэг setup-д нэг л удаа орно
   if(ok > 0)
      Note(StringFormat("%s %s %s · %s%s @ %.2f · SL %.2f · TP %.2f/%.2f/%.2f · %d×%.2f lot",
                        market ? "📥 Орлоо" : "📌 Limit тавилаа", s.dir > 0 ? "BUY" : "SELL", s.tf, s.mdl == "" ? "" : "\"" + s.mdl + "\" ",
                        market ? "market" : "limit", s.en, s.sl, s.tp1, s.tp2, s.tp3, ok, lot));
   return ok > 0;
  }

void NewEntries(const MqlTick &tk)
  {
   const long nowMs = (long)TimeGMT() * 1000;
   int active = ActiveSetups();
   const double sd = StopsDist();
   for(int k = 0; k < SN && active < InpMaxSetups; k++)
     {
      Sig s = S[k];
      if(GlobalVariableCheck("OTd_" + s.id) || nowMs > s.exp)
         continue;
      if(PosLegs(s.id) + PendLegs(s.id) > 0)
         continue;
      if(MathAbs(s.en - s.sl) < InpMinSL)
         continue;
      const double px = s.dir > 0 ? tk.ask : tk.bid;            // оролтын үнэ
      const double far = s.dir * (px - s.en);                      // >0 = үнэ entry-ээс ашигтай талдаа (limit хүлээнэ)
      // Ш2 эвдэрсэн (missed) эсвэл SL-д ойрхон бол орохгүй
      if(s.dir > 0 ? tk.bid >= s.d2 : tk.ask <= s.d2)
         continue;
      if(s.dir > 0 ? tk.bid <= s.sl + sd : tk.ask >= s.sl - sd)
         continue;
      bool market = false;
      if(s.st == "P")
        {
         if(far > sd)
            market = false;                                       // ердийн limit
         else
            if(MathAbs(px - s.en) <= InpMaxSlip)
               market = true;                                     // брокерын үнэ entry-д аль хэдийн хүрсэн
            else
               continue;
        }
      else                                                        // "A": бот entry идэвхжсэн гэж үзсэн
        {
         if(!InpLate || s.pre != 1 || s.hit != 0 || MathAbs(px - s.en) > InpMaxSlip)
            continue;
         market = true;
        }
      if(Place(k, tk, market))
         active++;
     }
  }

//+------------------------------------------------------------------+
//| Удирдлага                                                        |
//+------------------------------------------------------------------+
void ManageOrders(const MqlTick &tk, const bool fresh)
  {
   const long nowMs = (long)TimeGMT() * 1000;
   const double sd = StopsDist();
   string id;
   int leg;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      const ulong t = OrderGetTicket(i);
      if(t == 0 || OrderGetInteger(ORDER_MAGIC) != InpMagic || OrderGetString(ORDER_SYMBOL) != SYM)
         continue;
      if(!ParseCmt(OrderGetString(ORDER_COMMENT), id, leg))
         continue;
      const ENUM_ORDER_TYPE ot = (ENUM_ORDER_TYPE)OrderGetInteger(ORDER_TYPE);
      const int dir = (ot == ORDER_TYPE_BUY_LIMIT || ot == ORDER_TYPE_BUY_STOP) ? 1 : -1;
      const int k = FindSig(id);
      string why = "";
      if(!fresh)
         why = "дохио хуучирсан (бот / интернэт)";
      else
         if(k < 0)
            why = "setup хүчингүй болсон";
         else
            if(nowMs > S[k].exp)
               why = "хугацаа дууссан";
            else
               if(S[k].hit > 0)
                  why = "бот TP1 хүрсэн гэж үзсэн, оролт хоцорсон";
               else
                  if(dir > 0 ? tk.bid >= S[k].d2 : tk.ask <= S[k].d2)
                     why = "Ш2 эвдэрсэн (missed)";
      if(why != "")
        {
         if(trade.OrderDelete(t))
            Print("Limit цуцаллаа ", Cmt(id, leg), " — ", why);
         if(!fresh || (k >= 0 && nowMs > S[k].exp))
            GlobalVariableDel("OTd_" + id);           // түр тасалдсан бол дохио сэргэхэд дахин тавина
         continue;
        }
      // Түвшин өөрчлөгдсөн бол шинэчилнэ
      const double p = OrderGetDouble(ORDER_PRICE_OPEN), sl = OrderGetDouble(ORDER_SL), tp = OrderGetDouble(ORDER_TP);
      const double nP = NP(S[k].en), nSL = NP(S[k].sl), nTP = NP(leg == 1 ? S[k].tp1 : leg == 2 ? S[k].tp2 : S[k].tp3);
      if(MathAbs(nP - p) <= Tol() && MathAbs(nSL - sl) <= Tol() && MathAbs(nTP - tp) <= Tol())
         continue;
      const bool valid = dir > 0 ? (nP < tk.ask - sd && nSL < nP - sd && nTP > nP + sd)
                         : (nP > tk.bid + sd && nSL > nP + sd && nTP < nP - sd);
      if(valid && trade.OrderModify(t, nP, nSL, nTP, ORDER_TIME_GTC, 0))
         Print("Limit шинэчиллээ ", Cmt(id, leg), StringFormat(" @ %.2f SL %.2f TP %.2f", nP, nSL, nTP));
     }
  }

void ManagePositions(const MqlTick &tk, const bool fresh)
  {
   const double sd = StopsDist();
   string id;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      const ulong t = PositionGetTicket(i);
      if(t == 0 || PositionGetInteger(POSITION_MAGIC) != InpMagic || PositionGetString(POSITION_SYMBOL) != SYM)
         continue;
      if(!ParseCmt(PositionGetString(POSITION_COMMENT), id, leg))
         continue;
      const int dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      const double op = PositionGetDouble(POSITION_PRICE_OPEN), sl = PositionGetDouble(POSITION_SL), tp = PositionGetDouble(POSITION_TP);
      const int legs = PosLegs(id), k = FindSig(id);
      double nSL = sl, nTP = tp;
      // TP1 хүрэхээс өмнө: бот pullback гүнзгийрэхэд TP-г шинэчилдэг (TP3 = min(E,1) + (1 − Ү0))
      if(legs == 3 && PendLegs(id) == 0 && fresh && k >= 0 && S[k].st == "A" && S[k].hit == 0)
         nTP = NP(leg == 1 ? S[k].tp1 : leg == 2 ? S[k].tp2 : S[k].tp3);
      // ⅓·⅓·⅓ дүрэм: 1-р хэсэг TP-ээр хаагдвал SL → entry, 2-р хэсэг TP-ээр хаагдвал 3-р хэсгийн SL → TP1
      const int h = GlobalVariableCheck("OTh_" + id) ? (int)GlobalVariableGet("OTh_" + id) : 0;
      if(h >= 1)
         nSL = Better(dir, nSL, NP(op));
      if(h >= 2 && leg == 3 && tp != 0)
         nSL = Better(dir, nSL, NP(op + (tp - op) / 3.0));
      const double cur = dir > 0 ? tk.bid : tk.ask;
      // Үнэ шинэ SL-ийг аль хэдийн давсан бол (TP1-ийн дараа entry рүү буцсан) зах зээлийн үнээр хаана
      if(nSL != sl && (dir > 0 ? cur <= nSL : cur >= nSL))
        {
         if(trade.PositionClose(t))
            Note(StringFormat("↩️ %s хамгаалсан SL (%.2f)-ээс цааш явсан тул хаалаа", Cmt(id, leg), nSL));
         continue;
        }
      if(dir > 0 ? (nSL >= cur - sd) : (nSL <= cur + sd))
         nSL = sl;                                                  // stops level-д ойрхон — дараагийн удаа
      if(dir > 0 ? (nTP <= cur + sd) : (nTP >= cur - sd))
         nTP = tp;
      if(MathAbs(nSL - sl) <= Tol() && MathAbs(nTP - tp) <= Tol())
         continue;
      if(trade.PositionModify(t, nSL, nTP))
         Print("Позиц шинэчиллээ ", Cmt(id, leg), StringFormat(" SL %.2f TP %.2f", nSL, nTP));
     }
  }

void Status(const string mode, const double pl, const double start)
  {
   MqlTick tk;
   SymbolInfoTick(SYM, tk);
   string s = "S Trader · OT Bridge v1.00 · " + SYM + (AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO ? " · DEMO" : " · REAL") + "\n";
   s += "Төлөв: " + mode + "\n";
   s += "Дохио: " + (gLastOk > 0 ? TimeToString(gLastOk, TIME_MINUTES | TIME_SECONDS) : "—") + " татсан · бот " +
        (gT > 0 ? IntegerToString(((long)TimeGMT() * 1000 - gT) / 60000) + " мин өмнө" : "—") + " · " + IntegerToString(SN) + " setup · " + gSrc + "\n";
   if(gPx > 0)
      s += StringFormat("Ботын үнэ %.2f · брокер bid %.2f · зөрүү %+.2f (offset %.2f)\n", gPx, tk.bid, tk.bid - (gPx + InpOffset), InpOffset);
   s += StringFormat("Өнөөдөр: %+.2f$ (%.2f%%) · хязгаар −%.1f%% · нээлттэй setup %d/%d\n", pl, start > 0 ? pl / start * 100 : 0, InpDailyLossPct, ActiveSetups(), InpMaxSetups);
   if(gLastErr != "")
      s += "⚠ " + gLastErr + "\n";
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
      s += "⚠ Algo Trading унтраатай байна — toolbar дээрх \"Algo Trading\" товчийг асаа\n";
   Comment(s);
  }

void Run()
  {
   MqlTick tk;
   if(!SymbolInfoTick(SYM, tk) || tk.bid <= 0)
      return;
   const bool fresh = Fresh();
   double pl = 0, start = 0;
   DayPL(pl, start);
   const string today = TimeToString(TimeCurrent(), TIME_DATE);
   if(gHaltDay != "" && gHaltDay != today)
     { gHaltDay = ""; Note("🌅 Шинэ өдөр — арилжаа дахин идэвхжлээ"); }
   if(gHaltDay == "" && InpDailyLossPct > 0 && start > 0 && pl <= -InpDailyLossPct / 100.0 * start)
     {
      gHaltDay = today;
      DeleteAll("өдрийн алдагдлын хязгаар");
      CloseAll("өдрийн алдагдлын хязгаар");
      Note(StringFormat("🛑 Өдрийн алдагдлын хязгаар (−%.1f%%) хүрлээ: %+.2f$. Өнөөдөр шинэ арилжаа хийхгүй.", InpDailyLossPct, pl));
     }
   const bool kill = InpKill || gRemoteKill || (GlobalVariableCheck("OT_KILL") && GlobalVariableGet("OT_KILL") > 0);
   if(kill)
     {
      DeleteAll("kill-switch");
      if(InpKillClose)
         CloseAll("kill-switch");
      if(!gKillNoted)
         Note("⛔ Kill-switch идэвхжлээ — " + (InpKill ? "EA тохиргоо" : gRemoteKill ? "GitHub MT5_KILL" : "OT_KILL global variable"));
      gKillNoted = true;
      Status("⛔ KILL-SWITCH", pl, start);
      return;
     }
   if(gKillNoted)
     { gKillNoted = false; Note("✅ Kill-switch унтарлаа"); }
   ManagePositions(tk, fresh);
   if(gHaltDay != "")
     {
      DeleteAll("өдрийн хязгаар");
      Status("🛑 Өдрийн алдагдлын хязгаар — маргааш хүртэл зогссон", pl, start);
      return;
     }
   ManageOrders(tk, fresh);
   if(fresh && TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED))
      NewEntries(tk);
   Status(fresh ? "✅ Ажиллаж байна" : "⏳ Дохио хуучирсан — шинэ оролт хийхгүй", pl, start);
  }

//+------------------------------------------------------------------+
int OnInit()
  {
   SYM = InpSymbol == "" ? _Symbol : InpSymbol;
   if(!SymbolSelect(SYM, true))
     { Alert("OT_Bridge: symbol олдсонгүй: ", SYM); return INIT_PARAMETERS_INCORRECT; }
   if((ENUM_ACCOUNT_MARGIN_MODE)AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING)
     { Alert("OT_Bridge: Hedging данс шаардлагатай (3 хэсэгт тус тусдаа TP)."); return INIT_FAILED; }
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO && !InpAllowReal)
     { Alert("OT_Bridge: Энэ бол REAL данс. Эхлээд DEMO дээр туршина уу (InpAllowReal = false)."); return INIT_FAILED; }
   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetTypeFillingBySymbol(SYM);
   trade.SetDeviationInPoints(50);
   GlobalVariablesDeleteAll("OTd_", TimeCurrent() - 14 * 86400);
   GlobalVariablesDeleteAll("OTh_", TimeCurrent() - 14 * 86400);
   EventSetTimer(5);
   Poll();
   Run();
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

void OnTimer()
  {
   if(TimeLocal() - gLastPoll >= InpPollSec)
      Poll();
   Run();
  }

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &req, const MqlTradeResult &res)
  {
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD || !HistoryDealSelect(trans.deal))
      return;
   if(HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagic || HistoryDealGetString(trans.deal, DEAL_SYMBOL) != SYM)
      return;
   const long en = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   if(en == DEAL_ENTRY_IN)
      return;                                    // оролтыг Place() мэдэгдсэн
   const long rs = HistoryDealGetInteger(trans.deal, DEAL_REASON);
   const double pr = HistoryDealGetDouble(trans.deal, DEAL_PROFIT) + HistoryDealGetDouble(trans.deal, DEAL_SWAP)
                     + HistoryDealGetDouble(trans.deal, DEAL_COMMISSION) + HistoryDealGetDouble(trans.deal, DEAL_FEE);
   const double price = HistoryDealGetDouble(trans.deal, DEAL_PRICE), vol = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
   const long pid = HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
   // Хаагдсан позицийн оролтын тайлбараас (OT id.хэсэг) аль хэсэг болохыг олно
   string id = "", cm = "";
   int leg = 0;
   if(HistorySelectByPosition(pid))
      for(int i = 0; i < HistoryDealsTotal(); i++)
        {
         const ulong d = HistoryDealGetTicket(i);
         if(d > 0 && HistoryDealGetInteger(d, DEAL_ENTRY) == DEAL_ENTRY_IN)
           { cm = HistoryDealGetString(d, DEAL_COMMENT); break; }
        }
   const bool ok = ParseCmt(cm, id, leg);
   if(ok && rs == DEAL_REASON_TP && leg <= 2)
     {
      const int h = GlobalVariableCheck("OTh_" + id) ? (int)GlobalVariableGet("OTh_" + id) : 0;
      GlobalVariableSet("OTh_" + id, MathMax(h, leg));     // ManagePositions үлдсэн хэсгийн SL-ийг зөөнө
     }
   const string what = rs == DEAL_REASON_TP ? "✅ TP" + (ok ? IntegerToString(leg) : "")
                       : rs == DEAL_REASON_SL ? (pr >= 0 ? "🔒 Хамгаалсан SL" : "⛔ SL") : "Позиц";
   Note(StringFormat("%s хаагдлаа%s @ %.2f · %.2f lot · %+.2f$ · данс %.2f", what, ok ? " (" + id + ")" : "",
                     price, vol, pr, AccountInfoDouble(ACCOUNT_BALANCE)));
  }

void OnTick() { }
//+------------------------------------------------------------------+

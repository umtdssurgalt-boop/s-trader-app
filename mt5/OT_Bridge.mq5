//+------------------------------------------------------------------+
//| OT_Bridge.mq5 — S Trader бот → MetaTrader 5 (DEMO)               |
//|                                                                  |
//| Бот price-data branch-д signals.csv бичнэ (bot/lib/mt5.js).      |
//| Энэ EA түүнийг уншиж paper данстай ижил дүрмээр арилжаална:      |
//|  1) Үндсэн 2 оролт: 1-ийн цэг + Entry Zone дээр limit            |
//|     • TP2 дээр ашгийн 70%, TP3 дээр үлдсэн, SL = Ш0              |
//|     • TP1 хүрвэл бүх SL → entry + $1, бөглөгдөөгүй limit цуцлана |
//|     • Том цагийн лаа хаагдахаас өмнө бүгдийг хаана               |
//|       (1м: 30м, 1ц лаа арилжааны талд бол үргэлжлүүлэн барина)   |
//|  2) Шилжүүлэгчийн эхэнд entry (1м): market, SL = Ш0              |
//|     • 1м лаа BE зайнаас цааш хаагдвал SL → entry-ийн дэргэд      |
//|     • $90-ээс давсны дараа 5м лаа эсрэг хаагдахад гарна          |
//|  3) Pullback Setup (1м, 5м): market, шилжүүлэгчийн эсрэг         |
//|     • 1-ийн цэг 70%, Entry Zone 15%, pullback дуустал 15%        |
//|     • 1-ийн цэг хүрвэл үлдсэний SL → entry ± $1                  |
//| BE, том цагийн лаа, 5м лааны гаралтыг EA өөрөө брокерын үнээр    |
//| шууд хянадаг тул бот хоцорсон ч хамгаалалт ажиллана.             |
//| Зөвхөн hedging данс. Анхдагчаар зөвхөн DEMO данс дээр ажиллана.  |
//+------------------------------------------------------------------+
#property copyright "S Trader"
#property version   "2.20"
#property description "S Trader ботын OT дохиог MT5 DEMO данс дээр автоматаар арилжаална."
#property description "Tools → Options → Expert Advisors → Allow WebRequest: https://api.github.com"

#include <Trade\Trade.mqh>

input group "Дохионы эх үүсвэр"
input string InpToken     = "";     // GitHub token (OT_Feed-ийнхтэй ижил). Хоосон бол 65 сек тутам татна
input string InpUrl       = "https://api.github.com/repos/umtdssurgalt-boop/s-trader-app/contents/signals.csv?ref=price-data"; // URL, эсвэл file:signals.csv (Common\Files)
input int    InpPollSec   = 15;     // Хэдэн секунд тутам татах (token-той үед)
input int    InpStaleMin  = 10;     // Бот ийм олон минут чимээгүй бол limit цуцалж, шинэ оролт хийхгүй

input group "Арилжаа"
input string InpSymbol    = "";     // Брокерын алтны symbol (хоосон = энэ chart-ын symbol)
input bool   InpOT        = true;   // OT Setup: 1-ийн цэг + Entry Zone
input bool   InpSE        = true;   // A+ Setup: шилжүүлэгчийн эхэнд entry (1м)
input bool   InpPB        = true;   // Pullback Setup: шилжүүлэгч дуусахад эсрэг чиглэлд (1м, 5м)
input double InpLotMult   = 1.0;    // Ботын lot-ыг үржүүлэх (0.5 = хагас эрсдэл)
input double InpMaxLot    = 0.5;    // Нэг захиалгын lot-ын дээд хязгаар (хамгаалалт)
input int    InpMaxSetups = 3;      // Нэг дор нээлттэй OT Setup
input int    InpMaxSE     = 3;      // Нэг дор нээлттэй A+ Setup
input int    InpMaxPB     = 3;      // Нэг дор нээлттэй Pullback Setup
input double InpOffset    = 0;      // Брокерын үнэ − ботын үнэ ($), бүх түвшинд нэмэгдэнэ
input double InpMaxSlip   = 0.5;    // Limit амжаагүй үед entry-ээс зөвшөөрөх зай ($)
input int    InpSeMaxAge  = 180;    // A+ / Pullback Setup: лаа хаагдсанаас хойш хамгийн ихдээ (сек)
input double InpSeSlipPct = 20;     // A+ / Pullback Setup: үнэ SL хүртэлх зайн ийм %-иас холдсон бол орохгүй
input double InpMaxSpread = 1.0;    // Spread үүнээс их ($) бол market-аар орохгүй

input group "Хамгаалалт"
input double InpDailyLossUsd = 600; // Өдрийн алдагдлын хязгаар ($), 0 = унтраах
input double InpDailyLossPct = 30;  // Өдрийн алдагдлын хязгаар (% өдрийн эхний данс), 0 = унтраах
input bool   InpKill      = false;  // Kill-switch: бүх limit цуцлах, шинэ оролт хийхгүй
input bool   InpKillClose = true;   // Kill идэвхжихэд нээлттэй позицийг мөн хаах
input bool   InpAllowReal = false;  // Бодит (real) данс дээр ажиллахыг зөвшөөрөх

input group "Бусад"
input long   InpMagic     = 20261219; // Magic number
input bool   InpPush      = true;     // MT5 утасны апп руу push мэдэгдэл (Options → Notifications)

// Захиалгын тайлбар "OT <id>.<хэсэг>": 1 = 1-ийн цэг→TP2, 2 = 1-ийн цэг→TP3, 3 = Zone→TP2, 4 = Zone→TP3, 5 = шилжүүлэгчийн эхэнд entry,
// 6 = Pullback → 1-ийн цэг, 7 = Pullback → Zone, 8 = Pullback дуустал
struct Sig
  {
   string            id;
   string            tf;
   string            mdl;
   int               dir;
   long              sec;
   double            e1, lot1, cut1, e2, lot2, cut2;
   double            sl, tp1, tp2, tp3, d2;
   long              hms;
   double            be, cost;
   long              maxSec;
   double            loss;
   long              exp;
   int               fill, hold;
  };
struct Ent
  {
   string            id;
   string            mdl;
   int               dir;
   double            e, lot, sl, tp;
   int               hold;
   double            beT, be, rew, cost;
   long              maxSec;
   double            loss;
   long              t, exp;
  };

struct Pul
  {
   string            id;
   int               dir;
   long              sec;
   double            e, lot[3], sl, tp[3];
   double            be, cost;
   long              maxSec;
   double            loss;
   long              t, exp;
  };

Sig      S[];
int      SN = 0;
Pul      U[];
int      UN = 0;
Ent      Q[];
int      QN = 0;
long     gT = 0;              // файлын үүсгэсэн цаг (ms, UTC)
bool     gRemoteKill = false;
double   gPx = 0;
string   gSrc = "";
string   gTok = "";
datetime gLastOk = 0;
datetime gLastPoll = 0;
datetime gRetryAt = 0;        // захиалга бүхэлдээ татгалзагдсан бол дахин оролдох цаг
datetime gTpRetry = 0;        // TP шинэчлэлт татгалзагдсан бол дахин оролдох цаг
datetime gBarM1 = 0;
string   gLastErr = "";
string   gHaltDay = "";
bool     gKillNoted = false;
string   SYM;
CTrade   trade;

//+------------------------------------------------------------------+
//| Туслах                                                           |
//+------------------------------------------------------------------+
void Note(const string msg)
  {
   Print(msg);
   if(InpPush)
      SendNotification(StringSubstr("OT " + SYM + ": " + msg, 0, 255));
  }

double Tick()
  {
   const double t = SymbolInfoDouble(SYM, SYMBOL_TRADE_TICK_SIZE);
   return t > 0 ? t : SymbolInfoDouble(SYM, SYMBOL_POINT);
  }
double Tol()       { return 2 * Tick(); }
double StopsDist() { return (double)(SymbolInfoInteger(SYM, SYMBOL_TRADE_STOPS_LEVEL) + 2) * SymbolInfoDouble(SYM, SYMBOL_POINT); }
double Contract()  { const double c = SymbolInfoDouble(SYM, SYMBOL_TRADE_CONTRACT_SIZE); return c > 0 ? c : 100; }
long   NowMs()     { return (long)TimeGMT() * 1000; }

double NP(const double p)
  {
   const double ts = Tick();
   return NormalizeDouble(MathRound(p / ts) * ts, (int)SymbolInfoInteger(SYM, SYMBOL_DIGITS));
  }

// Lot-ыг алхамд доош тааруулна. Хамгийн бага lot-оос бага бол 0 (тэр хэсгийг хийхгүй)
double NV(double v)
  {
   const double step = SymbolInfoDouble(SYM, SYMBOL_VOLUME_STEP), mn = SymbolInfoDouble(SYM, SYMBOL_VOLUME_MIN);
   v = MathMin(MathMin(v, InpMaxLot), SymbolInfoDouble(SYM, SYMBOL_VOLUME_MAX));
   if(step > 0)
      v = MathFloor(v / step + 1e-6) * step;
   return v + 1e-9 < mn ? 0 : NormalizeDouble(v, 3);
  }

// Setup-ын төлөвийг terminal-ын Global Variable-д хадгална (EA / MT5 дахин ассан ч алдагдахгүй)
string GK(const string k, const string id) { return "OT" + k + "_" + id; }
double GG(const string k, const string id) { return GlobalVariableCheck(GK(k, id)) ? GlobalVariableGet(GK(k, id)) : 0; }
bool   GH(const string k, const string id) { return GlobalVariableCheck(GK(k, id)); }
void   GS(const string k, const string id, const double v) { GlobalVariableSet(GK(k, id), v); }
void   GD(const string k, const string id) { GlobalVariableDel(GK(k, id)); }

string Cmt(const string id, const int leg) { return "OT " + id + "." + IntegerToString(leg); }
bool ParseCmt(const string c, string &id, int &leg)
  {
   const int L = StringLen(c);
   if(L < 7 || StringSubstr(c, 0, 3) != "OT " || StringSubstr(c, L - 2, 1) != ".")
      return false;
   id = StringSubstr(c, 3, L - 5);
   leg = (int)StringToInteger(StringSubstr(c, L - 1, 1));
   return leg >= 1 && leg <= 8;
  }

// Манай позиц / захиалга мөн эсэх (сонгосны дараа дуудна)
bool MyPos(const int i, ulong &t, string &id, int &leg)
  {
   t = PositionGetTicket(i);
   return t != 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic && PositionGetString(POSITION_SYMBOL) == SYM
          && ParseCmt(PositionGetString(POSITION_COMMENT), id, leg);
  }
bool MyOrd(const int i, ulong &t, string &id, int &leg)
  {
   t = OrderGetTicket(i);
   return t != 0 && OrderGetInteger(ORDER_MAGIC) == InpMagic && OrderGetString(ORDER_SYMBOL) == SYM
          && ParseCmt(OrderGetString(ORDER_COMMENT), id, leg);
  }

int FindSig(const string id)
  {
   for(int i = 0; i < SN; i++)
      if(S[i].id == id)
         return i;
   return -1;
  }

int CountPos(const string id)
  {
   int c = 0, leg;
   ulong t;
   string p;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(MyPos(i, t, p, leg) && p == id)
         c++;
   return c;
  }
int CountOrd(const string id)
  {
   int c = 0, leg;
   ulong t;
   string p;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
      if(MyOrd(i, t, p, leg) && p == id)
         c++;
   return c;
  }

// Нээлттэй (позиц эсвэл limit-тэй) ялгаатай setup-ууд
int ActiveIds(string &ids[])
  {
   int n = 0, leg;
   ulong t;
   string p;
   ArrayResize(ids, 0);
   const int np = PositionsTotal(), no = OrdersTotal();
   for(int i = 0; i < np + no; i++)
     {
      const bool ok = i < np ? MyPos(i, t, p, leg) : MyOrd(i - np, t, p, leg);
      if(!ok)
         continue;
      bool seen = false;
      for(int j = 0; j < n; j++)
         if(ids[j] == p)
            seen = true;
      if(!seen)
        {
         ArrayResize(ids, n + 1);
         ids[n++] = p;
        }
     }
   return n;
  }
// Шилжүүлэгчийн entry-г "r" төлөвөөр нь танина
bool IsSE(const string id) { return GH("r", id); }
// Pullback Setup-ыг "u" (хүрээний урт, сек) төлөвөөр нь танина
bool IsPB(const string id) { return GH("u", id); }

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
        {
         gLastErr = "файл нээгдсэнгүй: " + nm + " (" + IntegerToString(GetLastError()) + ")";
         return false;
        }
      FileReadArray(h, res, 0, (int)FileSize(h));
      FileClose(h);
      txt = CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8);
      return true;
     }
   char data[];
   string hdr;
   string head = "Accept: application/vnd.github.raw+json\r\nUser-Agent: S-Trader-OT-Bridge\r\nCache-Control: no-cache\r\n";
   if(gTok != "")
      head += "Authorization: Bearer " + gTok + "\r\n";
   ResetLastError();
   const int code = WebRequest("GET", InpUrl, head, 8000, data, res, hdr);
   if(code == -1)
     {
      const int e = GetLastError();
      gLastErr = e == 4014 ? "WebRequest зөвшөөрөгдөөгүй: Tools → Options → Expert Advisors → https://api.github.com нэмнэ үү"
                 : "WebRequest алдаа " + IntegerToString(e);
      return false;
     }
   if(code != 200)
     {
      gLastErr = "HTTP " + IntegerToString(code) + (code == 401 ? " — token буруу эсвэл хугацаа дууссан" : code == 403 || code == 429 ? " — хүсэлтийн хязгаар, InpToken оруулна уу" : code == 404 ? " — signals.csv хараахан алга" : "");
      return false;
     }
   txt = CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8);
   return true;
  }

double PxOf(const string s) { const double p = StringToDouble(s); return p > 0 ? p + InpOffset : 0; }

bool Parse(const string txt)
  {
   string L[];
   const int n = StringSplit(txt, '\n', L);
   Sig a[];
   Ent b[];
   Pul c[];
   int na = 0, nb = 0, nc = 0;
   bool v = false, end = false, kill = false;
   long T = 0;
   double px = 0;
   string src = "";
   for(int i = 0; i < n; i++)
     {
      string ln = L[i];
      StringTrimLeft(ln);
      StringTrimRight(ln);
      string f[];
      const int m = StringSplit(ln, ';', f);
      if(m < 1)
         continue;
      if(f[0] == "V" && m >= 2)
         v = f[1] == "2";
      if(f[0] == "T" && m >= 2)
         T = StringToInteger(f[1]);
      if(f[0] == "KILL" && m >= 2)
         kill = f[1] == "1";
      if(f[0] == "SRC" && m >= 2)
         src = f[1];
      if(f[0] == "PX" && m >= 3)
         px = StringToDouble(f[1]);
      if(f[0] == "END")
         end = true;
      if(f[0] == "S" && m >= 24)
        {
         Sig s;
         s.id   = f[1];
         s.dir  = f[2] == "B" ? 1 : -1;
         s.tf   = f[3];
         s.sec  = StringToInteger(f[4]);
         s.e1   = PxOf(f[5]);
         s.lot1 = StringToDouble(f[6]);
         s.cut1 = StringToDouble(f[7]);
         s.e2   = PxOf(f[8]);
         s.lot2 = StringToDouble(f[9]);
         s.cut2 = StringToDouble(f[10]);
         s.sl   = PxOf(f[11]);
         s.tp1  = PxOf(f[12]);
         s.tp2  = PxOf(f[13]);
         s.tp3  = PxOf(f[14]);
         s.d2   = PxOf(f[15]);
         s.hms  = StringToInteger(f[16]);
         s.be   = StringToDouble(f[17]);
         s.cost = StringToDouble(f[18]);
         s.maxSec = StringToInteger(f[19]);
         s.loss = StringToDouble(f[20]);
         s.exp  = StringToInteger(f[21]);
         s.fill = (int)StringToInteger(f[22]);
         s.mdl  = f[23];
         s.hold = m >= 25 ? (int)StringToInteger(f[24]) : 0;
         if(s.id != "" && s.sl > 0 && s.tp1 > 0 && s.tp2 > 0 && s.tp3 > 0 && s.sec > 0 && s.loss > 0)
           {
            ArrayResize(a, na + 1);
            a[na++] = s;
           }
        }
      if(f[0] == "E" && m >= 19)
        {
         Ent e;
         e.id   = f[1];
         e.dir  = f[2] == "B" ? 1 : -1;
         e.e    = PxOf(f[5]);
         e.lot  = StringToDouble(f[6]);
         e.sl   = PxOf(f[7]);
         e.tp   = PxOf(f[8]);
         e.hold = (int)StringToInteger(f[9]);
         e.beT  = StringToDouble(f[10]);
         e.be   = StringToDouble(f[11]);
         e.rew  = StringToDouble(f[12]);
         e.cost = StringToDouble(f[13]);
         e.maxSec = StringToInteger(f[14]);
         e.loss = StringToDouble(f[15]);
         e.t    = StringToInteger(f[16]);
         e.exp  = StringToInteger(f[17]);
         e.mdl  = f[18];
         if(e.id != "" && e.e > 0 && e.sl > 0 && e.rew > 0 && e.loss > 0)
           {
            ArrayResize(b, nb + 1);
            b[nb++] = e;
           }
        }
      if(f[0] == "P" && m >= 20)
        {
         Pul u;
         u.id  = f[1];
         u.dir = f[2] == "B" ? 1 : -1;
         u.sec = StringToInteger(f[4]);
         u.e   = PxOf(f[5]);
         for(int j = 0; j < 3; j++)
           {
            u.lot[j] = StringToDouble(f[6 + j]);
            u.tp[j]  = PxOf(f[10 + j]);
           }
         u.sl   = PxOf(f[9]);
         u.be   = StringToDouble(f[13]);
         u.cost = StringToDouble(f[14]);
         u.maxSec = StringToInteger(f[15]);
         u.loss = StringToDouble(f[16]);
         u.t    = StringToInteger(f[17]);
         u.exp  = StringToInteger(f[18]);
         if(u.id != "" && u.e > 0 && u.sl > 0 && u.tp[0] > 0 && u.tp[2] > 0 && u.sec > 0 && u.loss > 0)
           {
            ArrayResize(c, nc + 1);
            c[nc++] = u;
           }
        }
     }
   if(!v || !end || T <= 0)
     {
      gLastErr = "signals.csv бүрэн биш эсвэл хувилбар таарахгүй байна";
      return false;
     }
   if(T < gT)
      return true;                                      // кэшээс хуучин хувилбар ирсэн — өмнөхөөрөө үлдэнэ
   ArrayResize(S, na);
   for(int i = 0; i < na; i++)
      S[i] = a[i];
   SN = na;
   ArrayResize(Q, nb);
   for(int i = 0; i < nb; i++)
      Q[i] = b[i];
   QN = nb;
   ArrayResize(U, nc);
   for(int i = 0; i < nc; i++)
      U[i] = c[i];
   UN = nc;
   gT = T;
   gRemoteKill = kill;
   gPx = px;
   gSrc = src;
   return true;
  }

void Poll()
  {
   gLastPoll = TimeLocal();
   string txt;
   if(Fetch(txt) && Parse(txt))
     {
      gLastOk = TimeLocal();
      gLastErr = "";
     }
   else
      Print("OT_Bridge: ", gLastErr);
  }

bool Fresh() { return gT > 0 && NowMs() - gT <= (long)InpStaleMin * 60000; }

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
      if(t != 0 && PositionGetInteger(POSITION_MAGIC) == InpMagic)
         fl += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
     }
   pl = closed + fl;
   start = AccountInfoDouble(ACCOUNT_BALANCE) - closed;
  }

// id = "" бол бүгдийг
void DeleteOrders(const string id, const string why)
  {
   ulong t;
   string p;
   int leg;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
      if(MyOrd(i, t, p, leg) && (id == "" || p == id))
         if(trade.OrderDelete(t))
           {
            Print("Limit цуцаллаа ", Cmt(p, leg), " — ", why);
            if(!GH("f", p) && CountPos(p) == 0)
               GD("d", p);                              // нэг ч оролт бөглөгдөөгүй — дохио сэргэвэл дахин тавьж болно
           }
  }
void ClosePositions(const string id, const string why)
  {
   ulong t;
   string p;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(MyPos(i, t, p, leg) && (id == "" || p == id))
         if(trade.PositionClose(t))
            Print("Позиц хаалаа ", Cmt(p, leg), " — ", why);
  }

bool TradeOk()
  {
   const uint rc = trade.ResultRetcode();
   return rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_PLACED || rc == TRADE_RETCODE_DONE_PARTIAL;
  }

//+------------------------------------------------------------------+
//| Үндсэн 2 оролт                                                   |
//+------------------------------------------------------------------+
// Setup-ын нэг хэсгийн үнэ, TP, lot. Нийт SL-ийн алдагдал loss-оос хэтрэхгүй
double LegLot(const Sig &s, const int leg, double &en, double &tp)
  {
   en = leg <= 2 ? s.e1 : s.e2;
   tp = (leg == 1 || leg == 3) ? s.tp2 : s.tp3;
   const double full = leg <= 2 ? s.lot1 : s.lot2, cut = leg <= 2 ? s.cut1 : s.cut2;
   if(en <= 0 || full <= 0)
      return 0;
   const double risk = (s.lot1 * MathAbs(s.e1 - s.sl) + s.lot2 * MathAbs(s.e2 - s.sl)) * 100;
   const double k = (risk > s.loss ? s.loss / risk : 1.0) * InpLotMult * 100.0 / Contract();
   const double part = (leg == 1 || leg == 3) ? cut : full - cut;
   return NV(part * k);
  }

// Том цагийн лааны сүүлийн лаан дээр шинээр орохгүй (тэр дороо хаагдах тул)
bool LastBar(const Sig &s)
  {
   const long g = (long)TimeGMT();
   return s.hms > 0 && (g / s.sec * s.sec + s.sec) / s.hms > g / s.hms;
  }

void PlaceSetup(const Sig &s, const MqlTick &tk)
  {
   const double sd = StopsDist(), px = s.dir > 0 ? tk.ask : tk.bid;
   const double sl = NP(s.sl);
   int mask = 0, n = 0;
   double tot = 0;
   string how = "";
   for(int leg = 1; leg <= 4; leg++)
     {
      double en, tp;
      double lot = LegLot(s, leg, en, tp);
      if(lot <= 0)
         continue;
      en = NP(en);
      tp = NP(tp);
      const double gap = s.dir * (px - en);             // > 0 = үнэ limit-ээс дээш (BUY), limit хүлээнэ
      const bool filled = (s.fill & (leg <= 2 ? 1 : 2)) != 0;
      bool market = false;
      if(filled || gap <= sd)
        {
         // Ботын тооцоогоор энэ түвшин бөглөгдсөн эсвэл брокерын үнэ хүрсэн: ойрхон бол market-аар, хол явсан бол араас нь гүйхгүй
         if(gap > InpMaxSlip || tk.ask - tk.bid > InpMaxSpread)
            continue;
         market = true;
         if(gap > 0)
            lot = NV(lot * MathAbs(en - sl) / MathAbs(px - sl));    // муу үнээр орвол алдагдал хэтрэхгүйгээр lot-ыг багасгана
         if(lot <= 0)
            continue;
        }
      const string c = Cmt(s.id, leg);
      if(market)
        {
         if(s.dir > 0)
            trade.Buy(lot, SYM, 0, sl, tp, c);
         else
            trade.Sell(lot, SYM, 0, sl, tp, c);
        }
      else
        {
         if(s.dir > 0)
            trade.BuyLimit(lot, en, SYM, sl, tp, ORDER_TIME_GTC, 0, c);
         else
            trade.SellLimit(lot, en, SYM, sl, tp, ORDER_TIME_GTC, 0, c);
        }
      if(TradeOk())
        {
         mask |= 1 << (leg - 1);
         n++;
         tot += lot;
         how += (how == "" ? "" : ", ") + (market ? "market " : "limit ") + DoubleToString(en, 2);
        }
      else
         Print("Захиалга амжилтгүй ", c, ": ", trade.ResultRetcode(), " ", trade.ResultRetcodeDescription());
     }
   if(n == 0)
     {
      gRetryAt = TimeLocal() + 60;
      return;
     }
   GS("d", s.id, (double)TimeCurrent());
   GS("p", s.id, mask);
   GS("t", s.id, s.tp1);
   GS("m", s.id, (double)s.hms);
   GS("k", s.id, s.hold);
   GS("b", s.id, s.be);
   GS("c", s.id, s.cost);
   GS("l", s.id, (double)s.maxSec);
   Note(StringFormat("📌 OT Setup %s %s · %s · SL %.2f · TP %.2f / %.2f / %.2f · нийт %.2f lot", s.dir > 0 ? "BUY" : "SELL", s.tf, how, s.sl, s.tp1, s.tp2, s.tp3, tot));
  }

// Дохио одоо ч хүчинтэй эсэх ("" = хүчинтэй)
string WhyNot(const Sig &s, const MqlTick &tk)
  {
   const double sd = StopsDist();
   if(NowMs() > s.exp)
      return "дохионы хугацаа дууссан";
   if(LastBar(s))
      return "том цагийн лаа хаагдах дөхсөн";
   if(s.dir > 0 ? tk.bid >= s.d2 : tk.ask <= s.d2)
      return "Ш2 эвдэрсэн";
   if(s.dir > 0 ? tk.bid <= s.sl + sd : tk.ask >= s.sl - sd)
      return "Ш0 эвдэрсэн";
   if(s.fill != 0 && (s.dir > 0 ? tk.bid >= s.tp1 : tk.ask <= s.tp1))
      return "TP1 аль хэдийн хүрсэн";
   return "";
  }

// Бөглөгдөөгүй setup: дохионоос хасагдсан бол цуцлах, түвшин өөрчлөгдсөн бол шинэчлэх
void SyncOrders(const string id, const MqlTick &tk, const bool fresh)
  {
   const int k = FindSig(id);
   const string why = !fresh ? "дохио хуучирсан (бот / интернэт)" : k < 0 ? "setup хүчингүй болсон" : WhyNot(S[k], tk);
   if(why != "")
     {
      DeleteOrders(id, why);
      return;
     }
   const double sd = StopsDist();
   ulong t;
   string p;
   int leg;
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      if(!MyOrd(i, t, p, leg) || p != id)
         continue;
      double en, tp;
      const double lot = LegLot(S[k], leg, en, tp), sl = NP(S[k].sl);
      en = NP(en);
      tp = NP(tp);
      if(MathAbs(lot - OrderGetDouble(ORDER_VOLUME_CURRENT)) > 1e-6)
        {
         DeleteOrders(id, "lot өөрчлөгдсөн, шинээр тавина");
         return;
        }
      if(MathAbs(en - OrderGetDouble(ORDER_PRICE_OPEN)) <= Tol() && MathAbs(sl - OrderGetDouble(ORDER_SL)) <= Tol() && MathAbs(tp - OrderGetDouble(ORDER_TP)) <= Tol())
         continue;
      if(S[k].dir > 0 ? en < tk.ask - sd : en > tk.bid + sd)
         trade.OrderModify(t, en, sl, tp, ORDER_TIME_GTC, 0);
     }
   GS("t", id, S[k].tp1);
  }

// SL → entry ± зай. Үнэ тэр түвшнээс дээш биш бол шимтгэлийн зай, entry рүү буцсан бол зах зээлийн үнээр хаана
void MoveBE(const ulong t, const string id, const int leg, const MqlTick &tk)
  {
   const int dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
   const double op = PositionGetDouble(POSITION_PRICE_OPEN), sl = PositionGetDouble(POSITION_SL), tp = PositionGetDouble(POSITION_TP);
   const double cur = dir > 0 ? tk.bid : tk.ask, sd = StopsDist();
   if(sl != 0 && dir * (sl - op) >= 0)
      return;                                           // аль хэдийн хамгаалсан
   const double o1 = GG("b", id), o2 = MathMin(o1, GG("c", id));
   for(int j = 0; j < 2; j++)
     {
      const double s = NP(op + dir * (j == 0 ? o1 : o2));
      if(dir * (cur - s) <= sd)
         continue;
      if(trade.PositionModify(t, s, tp) && TradeOk())
         Note(StringFormat("🛡 %s SL → %.2f (BE)", Cmt(id, leg), s));
      return;
     }
   if(dir * (cur - op) <= 0 && trade.PositionClose(t))
      Note(StringFormat("↩️ %s entry рүү буцсан тул хаалаа", Cmt(id, leg)));
  }

// Paper данс TP-г оролт бөглөгдсөн лааны үзүүр хүртэл шинэчилдэг. Бот тэр лаа хаагдсаны дараах түвшнийг илгээмэгц (fill != 0) дагаж шинэчилнэ
void SyncTp(const string id, const MqlTick &tk)
  {
   const int k = FindSig(id);
   if(k < 0 || S[k].fill == 0 || TimeLocal() < gTpRetry)
      return;
   if(!GH("h", id))
      GS("t", id, S[k].tp1);
   const int dir = S[k].dir;
   const double sd = StopsDist(), cur = dir > 0 ? tk.bid : tk.ask;
   bool bad = false;
   ulong t;
   string p;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(!MyPos(i, t, p, leg) || p != id || leg > 4)
         continue;
      const double tp = NP(leg == 1 || leg == 3 ? S[k].tp2 : S[k].tp3);
      if(MathAbs(tp - PositionGetDouble(POSITION_TP)) <= Tol())
         continue;
      if(dir * (cur - tp) >= 0)                         // үнэ шинэ TP-д аль хэдийн хүрсэн
        {
         if(trade.PositionClose(t) && TradeOk())
            Note(StringFormat("✅ %s TP %.2f хүрсэн тул хаалаа", Cmt(id, leg), tp));
         else
            bad = true;
         continue;
        }
      if(dir * (tp - cur) <= sd)
         continue;
      if(trade.PositionModify(t, PositionGetDouble(POSITION_SL), tp) && TradeOk())
         Print("TP шинэчиллээ ", Cmt(id, leg), " → ", DoubleToString(tp, 2));
      else
         bad = true;
     }
   for(int i = OrdersTotal() - 1; i >= 0; i--)
     {
      if(!MyOrd(i, t, p, leg) || p != id)
         continue;
      const double tp = NP(leg == 1 || leg == 3 ? S[k].tp2 : S[k].tp3);
      if(MathAbs(tp - OrderGetDouble(ORDER_TP)) > Tol() && !(trade.OrderModify(t, OrderGetDouble(ORDER_PRICE_OPEN), OrderGetDouble(ORDER_SL), tp, ORDER_TIME_GTC, 0) && TradeOk()))
         bad = true;
     }
   if(bad)
      gTpRetry = TimeLocal() + 5;
  }

long PosAge() { return (long)(TimeTradeServer() - (datetime)PositionGetInteger(POSITION_TIME)); }

// Одоо хаагдаж буй том цагийн лаа (x = хаагдах UTC сек) дээр 30м, 1ц лаа хоёулаа арилжааны талд эсэх.
// 1 = тийм, 0 = үгүй, -1 = лааны түүх ачаалагдаж амжаагүй
int HoldDir(const int dir, const long x, const MqlTick &tk)
  {
   const long off = (long)MathRound((double)((long)TimeTradeServer() - (long)TimeGMT()) / 1800.0) * 1800;
   const ENUM_TIMEFRAMES pf[2] = {PERIOD_M30, PERIOD_H1};
   const long len[2] = {1800, 3600};
   for(int i = 0; i < 2; i++)
     {
      const datetime open = (datetime)((x - 1) / len[i] * len[i] + off);
      MqlRates r[];
      if(CopyRates(SYM, pf[i], 0, 3, r) != 3)
         return -1;
      int k = 2;
      while(k >= 0 && r[k].time != open)
         k--;
      if(k < 0)
         return r[2].time < open ? -1 : 0;
      // Лаа хаагдсан бол өөрийнх нь хаалтаар, үгүй бол одоогийн bid үнээр (paper bid лаагаар тооцдог)
      if(dir * ((k == 2 ? tk.bid : r[k].close) - r[k].open) <= 0)
         return 0;
     }
   return 1;
  }

void ManageSetup(const string id, const MqlTick &tk, const bool fresh)
  {
   const int np = CountPos(id);
   ulong t;
   string p;
   int leg;
   if(np > 0 && !GH("f", id))                           // эхний оролт бөглөгдлөө: түвшин, хаах цаг тогтоно
     {
      long age = 0;
      for(int i = PositionsTotal() - 1; i >= 0; i--)
         if(MyPos(i, t, p, leg) && p == id)
            age = MathMax(age, PosAge());
      const long g = (long)TimeGMT() - age, h = (long)GG("m", id);
      GS("f", id, (double)g);
      if(h > 0)
         GS("x", id, (double)(g / h * h + h));
     }
   if(!GH("f", id))
     {
      SyncOrders(id, tk, fresh);
      return;
     }
   if(np == 0)
     {
      DeleteOrders(id, "арилжаа дууссан");
      return;
     }
   const long now = (long)TimeGMT();
   if(GH("x", id) && now >= (long)GG("x", id) - 5)
     {
      const int hold = (int)GG("k", id);
      if(hold > 0)
        {
         const long x = (long)GG("x", id), h = (long)GG("m", id);
         int dir = 0;
         for(int i = PositionsTotal() - 1; i >= 0; i--)
            if(MyPos(i, t, p, leg) && p == id)
               dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
         const int q = HoldDir(dir, x, tk);
         if(q < 0 && now < x)
            return;                                     // түүх ачаалагдахыг хаагдах хүртэл хүлээнэ
         if(q > 0)
           {
            if(hold == 2)
               GD("x", id);                             // шилжүүлэгч бүтэн цаг дамнасан: TP / SL хүртэл
            else
               GS("x", id, (double)(x + h));
            Note("⏳ " + id + ": 30м, 1ц лаа арилжааны талд тул үргэлжлүүлэн барина");
            return;
           }
        }
      DeleteOrders(id, "том цагийн лаа хаагдаж байна");
      ClosePositions(id, "том цагийн лаа хаагдаж байна");
      return;
     }
   if(GG("l", id) > 0 && now - (long)GG("f", id) > (long)GG("l", id))
     {
      DeleteOrders(id, "хугацаа дууссан");
      ClosePositions(id, "хугацаа дууссан");
      return;
     }
   SyncTp(id, tk);
   // TP1 хүрсэн эсэх: одоогийн үнэ, эсвэл TP2-ын хэсэг хаагдсан байх (EA унтарсан үед өнгөрсөн бол)
   if(!GH("h", id))
     {
      int have = 0, dir = 0;
      for(int i = PositionsTotal() - 1; i >= 0; i--)
         if(MyPos(i, t, p, leg) && p == id)
           {
            have |= 1 << (leg - 1);
            dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
           }
      for(int i = OrdersTotal() - 1; i >= 0; i--)
         if(MyOrd(i, t, p, leg) && p == id)
            have |= 1 << (leg - 1);
      const int gone = (int)GG("p", id) & ~have;
      const bool half = ((gone & 1) != 0 && (have & 2) != 0) || ((gone & 4) != 0 && (have & 8) != 0);
      if(half || (dir > 0 ? tk.bid >= GG("t", id) : tk.ask <= GG("t", id)))
        {
         GS("h", id, 1);
         Note("✅ TP1 хүрлээ (" + id + ") — SL-ийг entry рүү зөөнө");
        }
     }
   if(!GH("h", id))
      return;
   DeleteOrders(id, "TP1 хүрсэн");
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(MyPos(i, t, p, leg) && p == id)
         MoveBE(t, id, leg, tk);
  }

//+------------------------------------------------------------------+
//| Шилжүүлэгчийн эхэнд entry                                        |
//+------------------------------------------------------------------+
void PlaceEntry(const Ent &e, const MqlTick &tk)
  {
   const double px = e.dir > 0 ? tk.ask : tk.bid, sl = NP(e.sl), dist = e.dir * (px - e.sl), plan = e.dir * (e.e - e.sl);
   if(dist <= StopsDist() || plan <= 0 || tk.ask - tk.bid > InpMaxSpread)
      return;
   if(MathAbs(px - e.e) > plan * InpSeSlipPct / 100.0)
      return;                                           // үнэ хол явсан, араас нь гүйхгүй (ойртвол хугацаандаа дахин шалгана)
   const double lot = NV(MathMin(e.lot, e.loss / (dist * 100.0)) * InpLotMult * 100.0 / Contract());
   if(lot <= 0)
     {
      GS("d", e.id, (double)TimeCurrent());
      Print("A+ Setup алгаслаа: lot хэт бага ", e.id);
      return;
     }
   const double tp = e.hold != 0 ? 0 : NP(e.tp);        // "барих" горимд тогтсон TP байхгүй
   if(e.dir > 0)
      trade.Buy(lot, SYM, 0, sl, tp, Cmt(e.id, 5));
   else
      trade.Sell(lot, SYM, 0, sl, tp, Cmt(e.id, 5));
   if(!TradeOk())
     {
      Print("Захиалга амжилтгүй ", e.id, ": ", trade.ResultRetcode(), " ", trade.ResultRetcodeDescription());
      gRetryAt = TimeLocal() + 20;
      return;
     }
   GS("d", e.id, (double)TimeCurrent());
   GS("r", e.id, e.hold != 0 ? e.rew : -1);
   GS("g", e.id, e.beT);
   GS("b", e.id, e.be);
   GS("c", e.id, e.cost);
   GS("l", e.id, (double)e.maxSec);
   Note(StringFormat("⚡ A+ Setup %s %.2f lot @ %.2f · SL %.2f", e.dir > 0 ? "BUY" : "SELL", lot, px, e.sl));
  }

// Хаагдсан лаагаар шалгана (paper-ийн дүрэм): BE нь 1м, ашигтай гаралт нь 5м
void ManageEntry(const string id, const MqlTick &tk, const bool newBar)
  {
   ulong t;
   string p;
   int leg;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      if(!MyPos(i, t, p, leg) || p != id)
         continue;
      if(GG("l", id) > 0 && PosAge() > (long)GG("l", id))
        {
         ClosePositions(id, "хугацаа дууссан");
         return;
        }
      const int dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
      const double op = PositionGetDouble(POSITION_PRICE_OPEN), beT = GG("g", id), rew = GG("r", id);
      const datetime t0 = (datetime)PositionGetInteger(POSITION_TIME);
      if(newBar)
        {
         MqlRates r[];
         if(beT > 0 && !GH("h", id))
           {
            const int n = CopyRates(SYM, PERIOD_M1, 1, (int)MathMin(3000, PosAge() / 60 + 2), r);
            for(int j = 0; j < n; j++)
               if(r[j].time + 60 > t0 && dir * (r[j].close - op) >= beT)
                  GS("h", id, 1);
           }
         if(rew > 0 && CopyRates(SYM, PERIOD_M5, 0, 2, r) == 2)
           {
            // Сүүлийн хаагдсан 5м лаа яг одоо хаагдсан бол
            const int j = r[0].time < r[1].time ? 0 : 1;
            if(r[1 - j].time == gBarM1 && r[j].time + 300 > t0 && dir * (r[j].close - op) >= rew + GG("c", id) && dir * (r[j].close - r[j].open) < 0)
              {
               if(trade.PositionClose(t))
                  Note("✅ 5м лаа эргэсэн тул ашигтай гарлаа (" + id + ")");
               return;
              }
           }
        }
      if(GH("h", id))
         MoveBE(t, id, leg, tk);
     }
  }

//+------------------------------------------------------------------+
//| Pullback Setup                                                   |
//+------------------------------------------------------------------+
void PlacePull(const Pul &u, const MqlTick &tk)
  {
   // SELL-ийн SL ask үнээр цохигддог. Ойрхон SL spread-ээс болж paper-аас эрт цохигдохгүйн тулд spread-ийг нэмнэ
   const double px = u.dir > 0 ? tk.ask : tk.bid, slp = u.sl + (u.dir < 0 ? tk.ask - tk.bid : 0);
   const double sl = NP(slp), dist = u.dir * (px - slp), plan = u.dir * (u.e - u.sl), sd = StopsDist();
   if(dist <= sd || plan <= 0 || tk.ask - tk.bid > InpMaxSpread || u.dir * (u.tp[0] - px) <= sd)
      return;
   if(MathAbs(px - u.e) > plan * InpSeSlipPct / 100.0)
      return;                                           // үнэ хол явсан, араас нь гүйхгүй
   const double all = u.lot[0] + u.lot[1] + u.lot[2];
   if(all <= 0)
      return;
   const double k = MathMin(1.0, u.loss / (all * dist * 100.0)) * InpLotMult * 100.0 / Contract();
   int mask = 0, n = 0;
   double tot = 0;
   for(int j = 0; j < 3; j++)
     {
      const double lot = NV(u.lot[j] * k), tp = NP(u.tp[j]);
      if(lot <= 0 || u.dir * (tp - px) <= sd)
         continue;
      if(u.dir > 0)
         trade.Buy(lot, SYM, 0, sl, tp, Cmt(u.id, 6 + j));
      else
         trade.Sell(lot, SYM, 0, sl, tp, Cmt(u.id, 6 + j));
      if(TradeOk())
        {
         mask |= 1 << j;
         n++;
         tot += lot;
        }
      else
         Print("Захиалга амжилтгүй ", Cmt(u.id, 6 + j), ": ", trade.ResultRetcode(), " ", trade.ResultRetcodeDescription());
     }
   if(n == 0)
     {
      gRetryAt = TimeLocal() + 20;
      return;
     }
   GS("d", u.id, (double)TimeCurrent());
   GS("u", u.id, (double)u.sec);
   GS("p", u.id, mask);
   GS("t", u.id, u.tp[0]);
   GS("b", u.id, u.be);
   GS("c", u.id, u.cost);
   GS("l", u.id, (double)u.maxSec);
   Note(StringFormat("↩ Pullback Setup %s %.2f lot @ %.2f · SL %.2f · TP1 %.2f", u.dir > 0 ? "BUY" : "SELL", tot, px, u.sl, u.tp[0]));
  }

// TP1 (1-ийн цэг) хүрэхэд үлдсэний SL → BE. Дараа нь өөрийн хүрээний лаа эсрэг өнгөөр өмнөх лааны үзүүрийн цаана хаагдвал pullback дууссан
void ManagePull(const string id, const MqlTick &tk, const bool newBar)
  {
   ulong t;
   string p;
   int leg, have = 0, dir = 0;
   long age = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(MyPos(i, t, p, leg) && p == id)
        {
         have |= 1 << (leg - 6);
         dir = PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? 1 : -1;
         age = MathMax(age, PosAge());
        }
   if(have == 0)
      return;
   if(GG("l", id) > 0 && age > (long)GG("l", id))
     {
      ClosePositions(id, "хугацаа дууссан");
      return;
     }
   const bool gone = ((int)GG("p", id) & 1) != 0 && (have & 1) == 0;   // TP1-ийн хэсэг брокер дээр хаагдсан
   if(!GH("h", id) && (gone || (dir > 0 ? tk.bid >= GG("t", id) : tk.ask <= GG("t", id))))
     {
      GS("h", id, 1);
      Note("✅ 1-ийн цэг хүрлээ (" + id + ") — үлдсэний SL-ийг entry рүү зөөнө");
     }
   if(!GH("h", id))
      return;
   if(newBar)
     {
      const long sec = (long)GG("u", id);
      const ENUM_TIMEFRAMES pf = sec == 60 ? PERIOD_M1 : sec == 300 ? PERIOD_M5 : sec == 900 ? PERIOD_M15 : sec == 1800 ? PERIOD_M30 : PERIOD_H1;
      MqlRates r[];
      // Хуучнаас шинэ рүү: r[0] өмнөх, r[1] дөнгөж хаагдсан, r[2] нээлттэй лаа
      if(CopyRates(SYM, pf, 0, 3, r) == 3 && r[2].time == gBarM1 && dir * (r[1].close - r[1].open) < 0
         && (dir > 0 ? r[1].close < r[0].low : r[1].close > r[0].high))
        {
         ClosePositions(id, "pullback дууссан");
         Note("🏁 Pullback дууссан тул үлдсэнийг хаалаа (" + id + ")");
         return;
        }
     }
   for(int i = PositionsTotal() - 1; i >= 0; i--)
      if(MyPos(i, t, p, leg) && p == id && leg > 6)
         MoveBE(t, id, leg, tk);
  }

//+------------------------------------------------------------------+
//| Гол давталт                                                      |
//+------------------------------------------------------------------+
void Manage(const MqlTick &tk, const bool fresh)
  {
   MqlRates r[];
   bool newBar = false;
   if(CopyRates(SYM, PERIOD_M1, 0, 1, r) == 1 && r[0].time != gBarM1)
     {
      gBarM1 = r[0].time;
      newBar = true;
     }
   string ids[];
   const int n = ActiveIds(ids);
   for(int i = 0; i < n; i++)
     {
      if(IsSE(ids[i]))
         ManageEntry(ids[i], tk, newBar);
      else if(IsPB(ids[i]))
         ManagePull(ids[i], tk, newBar);
      else
         ManageSetup(ids[i], tk, fresh);
     }
  }

void NewEntries(const MqlTick &tk)
  {
   if(TimeLocal() < gRetryAt)
      return;
   string ids[];
   const int n = ActiveIds(ids);
   int ot = 0, se = 0, pb = 0;
   for(int i = 0; i < n; i++)
     {
      if(IsSE(ids[i]))
         se++;
      else if(IsPB(ids[i]))
         pb++;
      else
         ot++;
     }
   if(InpSE)
      for(int k = 0; k < QN && se < InpMaxSE; k++)
        {
         if(GH("d", Q[k].id) || NowMs() - Q[k].t > (long)InpSeMaxAge * 1000 || NowMs() > Q[k].exp)
            continue;
         PlaceEntry(Q[k], tk);
         if(CountPos(Q[k].id) > 0)
            se++;
        }
   if(InpPB)
      for(int k = 0; k < UN && pb < InpMaxPB; k++)
        {
         if(GH("d", U[k].id) || NowMs() - U[k].t > (long)InpSeMaxAge * 1000 || NowMs() > U[k].exp)
            continue;
         PlacePull(U[k], tk);
         if(CountPos(U[k].id) > 0)
            pb++;
        }
   if(InpOT)
      for(int k = 0; k < SN && ot < InpMaxSetups; k++)
        {
         if(GH("d", S[k].id) || CountPos(S[k].id) + CountOrd(S[k].id) > 0 || WhyNot(S[k], tk) != "")
            continue;
         PlaceSetup(S[k], tk);
         if(CountPos(S[k].id) + CountOrd(S[k].id) > 0)
            ot++;
        }
  }

void Status(const string mode, const double pl, const double start)
  {
   MqlTick tk;
   if(!SymbolInfoTick(SYM, tk))
      return;
   string ids[];
   string s = "S Trader · OT Bridge v2.20 · " + SYM + (AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO ? " · DEMO" : " · REAL") + "\n";
   s += "Төлөв: " + mode + "\n";
   s += "Дохио: бот " + (gT > 0 ? IntegerToString((NowMs() - gT) / 1000) + " сек өмнө" : "—") + " · " + IntegerToString(SN) + " OT Setup, " + IntegerToString(QN) + " A+ Setup, " + IntegerToString(UN) + " Pullback · " + gSrc + "\n";
   if(gPx > 0)
      s += StringFormat("Ботын үнэ %.2f · брокер %.2f · зөрүү %+.2f (offset %.2f)\n", gPx, tk.bid, tk.bid - gPx - InpOffset, InpOffset);
   s += StringFormat("Өнөөдөр: %+.2f$ · нээлттэй %d\n", pl, ActiveIds(ids));
   if(gLastErr != "")
      s += "⚠ " + gLastErr + "\n";
   if(gTok == "" && StringFind(InpUrl, "file:") != 0)
      s += "⚠ InpToken хоосон — дохиог 65 сек тутам л татна\n";
   if(AccountInfoString(ACCOUNT_CURRENCY) != "USD")
      s += "⚠ Дансны валют USD биш — $ хязгаар зөрнө\n";
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
      s += "⚠ Algo Trading унтраатай — toolbar дээрх \"Algo Trading\" товчийг асаа\n";
   Comment(s);
  }

void Run()
  {
   MqlTick tk;
   if(!SymbolInfoTick(SYM, tk) || tk.bid <= 0 || tk.ask <= 0)
      return;
   const bool fresh = Fresh();
   double pl = 0, start = 0;
   DayPL(pl, start);
   const string today = TimeToString(TimeCurrent(), TIME_DATE);
   if(gHaltDay != "" && gHaltDay != today)
     {
      gHaltDay = "";
      Note("🌅 Шинэ өдөр — арилжаа дахин идэвхжлээ");
     }
   if(gHaltDay == "" && ((InpDailyLossUsd > 0 && pl <= -InpDailyLossUsd) || (InpDailyLossPct > 0 && start > 0 && pl <= -InpDailyLossPct / 100.0 * start)))
     {
      gHaltDay = today;
      Note(StringFormat("🛑 Өдрийн алдагдлын хязгаар хүрлээ: %+.2f$. Өнөөдөр шинэ арилжаа хийхгүй.", pl));
     }
   const bool kill = InpKill || gRemoteKill || (GlobalVariableCheck("OT_KILL") && GlobalVariableGet("OT_KILL") > 0);
   if(kill || gHaltDay != "")
     {
      DeleteOrders("", kill ? "kill-switch" : "өдрийн алдагдлын хязгаар");
      if(!kill || InpKillClose)
         ClosePositions("", kill ? "kill-switch" : "өдрийн алдагдлын хязгаар");
      if(kill && !gKillNoted)
         Note("⛔ Kill-switch идэвхжлээ — " + (InpKill ? "EA тохиргоо" : gRemoteKill ? "GitHub MT5_KILL" : "OT_KILL"));
      gKillNoted = kill;
      Manage(tk, fresh);                                // InpKillClose = false үед үлдсэн позицийг хамгаална
      Status(kill ? "⛔ KILL-SWITCH" : "🛑 Өдрийн алдагдлын хязгаар — маргааш хүртэл зогссон", pl, start);
      return;
     }
   gKillNoted = false;
   Manage(tk, fresh);
   if(fresh && TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && MQLInfoInteger(MQL_TRADE_ALLOWED))
      NewEntries(tk);
   Status(fresh ? "✅ Ажиллаж байна" : "⏳ Дохио хуучирсан — шинэ оролт хийхгүй", pl, start);
  }

//+------------------------------------------------------------------+
int OnInit()
  {
   SYM = InpSymbol == "" ? _Symbol : InpSymbol;
   gTok = InpToken;
   StringTrimLeft(gTok);
   StringTrimRight(gTok);
   if(!SymbolSelect(SYM, true))
     {
      Alert("OT_Bridge: symbol олдсонгүй: ", SYM);
      return INIT_PARAMETERS_INCORRECT;
     }
   if(AccountInfoInteger(ACCOUNT_MARGIN_MODE) != ACCOUNT_MARGIN_MODE_RETAIL_HEDGING)
     {
      Alert("OT_Bridge: Hedging данс шаардлагатай (хэсэг бүр өөрийн TP-тэй).");
      return INIT_FAILED;
     }
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO && !InpAllowReal)
     {
      Alert("OT_Bridge: Энэ бол REAL данс. DEMO данс руу шилжинэ үү.");
      return INIT_FAILED;
     }
   trade.SetExpertMagicNumber((ulong)InpMagic);
   trade.SetTypeFillingBySymbol(SYM);
   trade.SetDeviationInPoints(50);
   EventSetTimer(1);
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
   const bool web = StringFind(InpUrl, "file:") != 0;
   if(TimeLocal() - gLastPoll >= (web && gTok == "" ? MathMax(65, InpPollSec) : InpPollSec))
      Poll();
   Run();
  }

void OnTick()
  {
   MqlTick tk;
   if(SymbolInfoTick(SYM, tk) && tk.bid > 0 && tk.ask > 0)
      Manage(tk, Fresh());
  }

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &req, const MqlTradeResult &res)
  {
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD || !HistoryDealSelect(trans.deal))
      return;
   if(HistoryDealGetInteger(trans.deal, DEAL_MAGIC) != InpMagic || HistoryDealGetInteger(trans.deal, DEAL_ENTRY) == DEAL_ENTRY_IN)
      return;
   const long rs = HistoryDealGetInteger(trans.deal, DEAL_REASON);
   const double pr = HistoryDealGetDouble(trans.deal, DEAL_PROFIT) + HistoryDealGetDouble(trans.deal, DEAL_SWAP)
                     + HistoryDealGetDouble(trans.deal, DEAL_COMMISSION) + HistoryDealGetDouble(trans.deal, DEAL_FEE);
   Note(StringFormat("%s @ %.2f · %.2f lot · %+.2f$ · данс %.2f", rs == DEAL_REASON_TP ? "✅ TP" : rs == DEAL_REASON_SL ? (pr >= 0 ? "🔒 BE" : "⛔ SL") : "Позиц хаагдлаа",
                     HistoryDealGetDouble(trans.deal, DEAL_PRICE), HistoryDealGetDouble(trans.deal, DEAL_VOLUME), pr, AccountInfoDouble(ACCOUNT_BALANCE)));
  }
//+------------------------------------------------------------------+

# 50 — Záložky Sound, Song, Visual a klávesy

Tahle kapitola je o tom, co uživatel vidí a na co kliká. Jak fungují `Canvas`, slidery a pravý panel, je v kapitole [40](40-okno-a-ovladaci-prvky.md), data písně v kapitole [20](20-pisen-a-data.md).

| Co | Soubor | Třída |
|---|---|---|
| záložka Sound | `sirens/ui/sound_page.py` | `SoundPage` |
| záložka Song | `sirens/ui/song_page.py` | `SongPage` |
| záložka Visual | `sirens/ui/visual_page.py`, `sirens/ui/fullscreen.py` | `VisualPage`, `FullscreenWindow` |
| klávesnice počítače jako piano | `sirens/ui/keys.py` | `KeyboardPlayer` |
| klaviatura na obrazovce | `sirens/ui/piano.py` | `PianoView` |
| mřížka na noty (piano roll) | `sirens/ui/pattern_view.py` | `PatternView` |
| časová osa | `sirens/ui/timeline_view.py` | `TimelineView` |

Všechny tři záložky jsou potomci `Page`: vlevo velká plocha, vpravo panel. Vysvětlivky k ovládání jsou v **tooltipech**, ukážou se po najetí myší.

## Čísla not (bez hudební teorie)

- Každá nota je celé číslo 0 až 127 (MIDI číslo). Vyšší číslo znamená vyšší tón.
- +1 je o **půltón** výš, tedy další klávesa na pianu, bílá nebo černá.
- +12 je o **oktávu** výš, fyzikálně dvojnásobná frekvence. 60 je C4 (prostřední C), 69 je A4 = 440 Hz.

`sirens/notes.py` z čísla dělá jméno. `pitch % 12` je zbytek po dělení (kolikátý tón v oktávě) a `pitch // 12 - 1` celočíselné dělení (kolikátá oktáva), takže 60 je `C4`. Jména jsou česká: `H`, ne anglické B. Černé klávesy jsou zbytky 1, 3, 6, 8, 10 (`is_black_key`).

## Klávesnice počítače (`sirens/ui/keys.py`)

| Klávesy | Co dělají |
|---|---|
| A S D F G H J K L | bílé klávesy od C |
| W E T Y U O P | černé klávesy (Z funguje jako Y, kvůli české klávesnici) |
| X / C | o oktávu níž / výš |
| mezerník | Play / Stop |

`KEY_NOTES` říká, o kolik půltónů je klávesa nad nejnižším C. Nota je `lowest_pitch() + KEY_NOTES[key]`, kde `lowest_pitch` je `12 * (octave + 1)`.

**Filtr událostí.** Obyčejný `Bind` na klávesu dostane jen prvek, který má **fokus** (typicky ten, na který se naposledy kliklo). `KeyboardPlayer` je proto `wx.EventFilter`: `FilterEvent` vidí každou událost aplikace dřív než prvky, takže hraní funguje všude. Vrátí buď `Event_Processed` (dál nepouštět), nebo `Event_Skip` (pusť dál). Stisk pouští dál, když píšeš do textového pole nebo držíš Cmd, Ctrl či jinou řídicí klávesu.

**Stisk a puštění.** `pressed_keys` si pamatuje, která držená klávesa hraje kterou notu. Je to potřeba ze dvou důvodů: držená klávesa posílá stisk opakovaně a mezi stiskem a puštěním se může změnit oktáva. `sounding` je množina znějících not.

**Play / Hold** (volba **Keys** vpravo nahoře na Sound). V režimu Play nota zní, dokud držíš klávesu. V režimu Hold první stisk notu zapne a druhý vypne, takže máš volné ruce na slidery:

```python
def press(self, pitch):
    if self.hold and pitch in self.sounding:
        self.stop_note(pitch)
    else:
        self.start_note(pitch)
```

`start_note` volá `engine.note_on(kanál, nota)`. Kanál patří vybrané stopě, takže hraje její nástroj. Když okno přestane být aktivní, puštění klávesy by už nepřišlo, proto `window_lost_focus` noty vypne (v režimu Hold je nechá).

## Klaviatura na obrazovce (`sirens/ui/piano.py`)

Tři oktávy od nejnižší noty klávesnice a nad nimi řádek s nápovědou, která ukazuje, jakou notu teď hraje klávesa A. `piano_keys` spočítá obdélník každé klávesy (`PianoKey`): nejdřív bílé, pak černé, které leží přes ně. `pitch_at` proto seznam prochází **pozpátku**, aby klik na černou klávesu nevzala bílá pod ní.

Myš volá stejné `press` / `release` jako klávesnice, takže Hold funguje i tady. Při tažení (mimo Hold) se stará nota pustí a nová zahraje. `update`, volané z časovače, překreslí jen tehdy, když se změnily znějící noty nebo oktáva.

## Záložka Sound (`sirens/ui/sound_page.py`)

Vlevo odshora: rámeček **SCOPE**, rámeček **SPECTRUM**, štítek s cestou signálu a klaviatura. Štítek píše jméno stopy a její zapnuté bloky (`Rack.describe`: `+` mezi zdroji, šipka před efektem), u prázdného racku `empty`.

Vpravo nahoře je pevná skupina **Output**: **Master** (hlasitost celé aplikace, neukládá se do písně) a **Keys**. Pod ní posuvný panel:

- **Track**: výběr stopy (**Edit**), její jméno (**Name**), **Copy sound** a po zkopírování i **Paste sound**,
- **Preset**: **Save** a **Load**,
- **Envelope**: obálka nástroje (Attack, Decay, Sustain, Release) a jeho Volume,
- bloky racku a tlačítko **Add block** (`StackEditor`).

**Preset** je soubor JSON se zvukem jedné stopy: obálka a bloky, bez not. `save_preset` ho zapíše přes `session.capture_sound`, `load_preset` nahraje přes `session.restore_sound`. Vadný nebo cizí soubor skončí hláškou. **Copy / Paste sound** používá stejný slovník, jen ho drží v paměti, a před přepsáním se zeptá.

`update` (z časovače) obnoví klaviaturu a grafy překreslí jen tehdy, když je nová nahrávka zvuku.

## Záložka Song (`sirens/ui/song_page.py`)

Nahoře mřížka s notami, dole časová osa. Vpravo:

- **Playback**: **Mode** (Loop opakuje právě upravované patterny, Song hraje časovou osu), **Tempo**, **Song length** a délka písně v minutách,
- nadpis se jménem stopy a tlačítky **Mute / Unmute**, **Duplicate** a **Remove**,
- **Pattern** A až H, **Length** 1 / 2 / 4 takty, **Clear pattern** a **Add track** (do 8 stop).

**Pattern** je krátký úsek not jedné stopy. Takt má 16 kroků. Zkrácení **Length** zahodí noty, které by začínaly za koncem.

Novou notu v mřížce `preview_note` hned zahraje: `note_on` a za 200 ms `wx.CallLater` pošle `note_off`. `CallLater` je odložené volání, které nezastaví okno.

`duplicate_track` zkopíruje zvuk i patterny, ale ne časovou osu. Poslední stopu smazat nejde. `set_mode` za běhu přehrávač zastaví a znovu pustí.

## Mřížka s notami (`sirens/ui/pattern_view.py`)

Vodorovně čas (kroky), svisle výška (24 řádků). Dole je pruh **Vel** (velocity), tedy jak silně je nota zahraná.

| Akce | Výsledek |
|---|---|
| klik do prázdného místa | přidá notu |
| stisk a tažení | nová nota se prodlouží |
| klik na notu | smaže ji |
| klik nebo tažení v pruhu Vel | nastaví sílu |
| kolečko | posune zobrazené výšky |

Převod mezi pixely a notami je jen dělení a násobení:

```python
def step_at(self, x):
    return int((x - NAMES_WIDTH) // self.step_width())

def pitch_at(self, y):
    return self.highest_pitch() - int((y - HEADER_HEIGHT) // self.row_height())
```

U výšky se odčítá od nejvyšší noty, protože nahoře jsou vysoké tóny a y na obrazovce roste dolů.

`add_or_remove_note` se zeptá `pattern.note_at`, jestli na místě nota je (i uprostřed dlouhé noty). Nově přidanou si zapamatuje v `stretched_note`, aby ji tažení mohlo prodlužovat. `set_velocity` nastaví sílu všem notám, které začínají v daném sloupci, nejméně 1, protože 0 v MIDI znamená „vypnout“. Slabší nota se kreslí průhledněji.

`draw` kreslí odspodu nahoru: řádky (černé klávesy tmavší), svislé čáry a čísla „takt.doba“, ukazatel přehrávání, noty, pruh Vel. Ukazatel je vidět jen v režimu Loop:

```python
step = self.player.playing_tick // TICKS_PER_STEP % self.track.current_pattern().steps()
```

**Tik** je nejmenší jednotka přehrávače, 48 na takt. Dělením počtem tiků na krok vyjde krok, `%` ho vrátí na začátek patternu.

`double_clicked` je schválně prázdná, jinak by rychlý dvojklik notu přidal a hned smazal.

## Časová osa (`sirens/ui/timeline_view.py`)

Řádek je stopa, sloupec takt. Obsazený takt má uvnitř písmeno patternu.

| Klik | Výsledek |
|---|---|
| číslo taktu nahoře | odtud začne hrát režim Song |
| takt v řádku stopy | vloží pattern, který má stopa vybraný, nebo ho smaže, když tam už je |
| tažení | totéž po dalších taktech |
| **M** | ztlumí stopu (totéž jako Mute v panelu) |
| jméno stopy | vybere stopu |
| kolečko | posune takty |

```python
def start_placing(self, track, bar):
    already_there = track.arrangement.get(bar) == track.current
    self.dragged_track = track
    self.pattern_to_place = ERASE if already_there else track.current
    self.place_pattern(bar)
```

Jestli se maže, nebo vkládá, se rozhodne jednou při stisku, takže jedno tažení nestřídá obojí. `arrangement` je slovník „číslo taktu → písmeno“, mazání je odebrání klíče.

Stejný pattern v sousedních taktech se kreslí jako jeden souvislý blok. Takty se ořezávají (`draw_only_inside`), aby nepřejely přes jména stop. Když se všechny takty nevejdou, proužek nahoře ukazuje, která část písně je vidět, a když při přehrávání ukazatel odjede z obrazovky, `follow_playhead` osu posune. Ztlumení se týká jen přehrávače, z klávesnice stopa hrát jde.

## Záložka Visual (`sirens/ui/visual_page.py`)

Vlevo rámeček s obrazem. Vpravo nahoře pevné tlačítko **Fullscreen**, pod ním vrstvy a **Add layer**. `VisualPage` vlastní `Painter`. `update` spočítá snímek **jednou** a ukáže ho tam, kde je potřeba:

```python
picture = self.painter.render(analyzer, seconds_passed)
if self.IsShown():
    self.view.show(picture)
if self.fullscreen:
    self.fullscreen.view.show(picture)
```

`FullscreenWindow` je druhé okno, ve kterém je jen obraz (`FullscreenView`). Když je připojený další monitor nebo projektor, otevře se na něm. Zavře se klávesou Esc nebo dvojklikem a přes `on_close` o tom dá stránce vědět. Obraz tak může běžet na projektoru, i když jsi přepnutý na jiné záložce.

## Jak to spolu souvisí

**Klávesa → zvuk:** `FilterEvent` → `key_down` → `press` → `engine.note_on` → MIDI zpráva → nástroj stopy.

**Klik v mřížce → píseň:** `PatternView` jen změní `pattern.notes`. Hraje je `Player` ve vlastním vlákně, který v každém tiku pošle noty, které právě začínají.

**Výběr stopy:** roletka Edit na Sound nebo jméno na časové ose → `MainFrame.select_track` → klávesnice dostane kanál, obě stránky se přestaví.

## Na co se tě můžou zeptat

**1. Jak se z klávesy S stane zvuk?**
Filtr událostí chytí stisk, z `KEY_NOTES` vezme posun 2 a přičte ho k nejnižší notě (ve výchozí oktávě 60), vyjde 62. `note_on` z toho udělá MIDI zprávu a nástroj na kanálu stopy zahraje D4.

**2. Proč filtr událostí a ne `Bind` na klávesu?**
Klávesu jinak dostane jen prvek s fokusem. Filtr ji vidí dřív než kdokoli.

**3. Jak funguje Hold?**
Stisk znějící notu vypne, jinak ji zapne. Puštění nedělá nic.

**4. Co je o oktávu výš?**
Číslo o 12 větší, frekvence dvojnásobná.

**5. Jak mřížka pozná, kam jsem klikl?**
Vydělí souřadnici šířkou kroku a výškou řádku, výšku odečte od nejvyšší zobrazené noty.

**6. Hraje mřížka noty při přehrávání?**
Ne, jen mění data. Hraje `Player`. Mřížka přehraje jen krátký náhled při přidání noty.

**7. Co je takt, krok a tik?**
Takt jsou 4 doby. Krok je políčko mřížky (16 na takt). Tik je jednotka přehrávače, 3 na krok.

**8. Co je preset a čím se liší od písně?**
Preset je zvuk jedné stopy (obálka a bloky). Píseň (Save v hlavičce) má tempo, délku, všechny stopy, noty, časovou osu i vrstvy obrazu.

**9. Proč se panel pokaždé staví celý znovu?**
Je to jednodušší než hlídat jednotlivé změny. Akce tlačítek se volají přes `wx.CallAfter`, takže se tlačítko nezničí uprostřed své události.

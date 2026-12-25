# 01 — Základy: Python, pyo, wxPython, numpy a zvuk

Minimum, bez kterého se v kódu nedá číst. Je tu jen to, co Sirens opravdu používá.

---

## 1. Python

### Modul, balíček, import

Každý `.py` soubor je **modul**, složka s moduly (`sirens/`, `sirens/audio/`) je **balíček**.

```python
from sirens.audio.rack import Rack
import wx
```

První řádek vezme ze souboru `sirens/audio/rack.py` třídu `Rack`, druhý celou knihovnu `wx`. Blok `if __name__ == "__main__":` se spustí, jen když soubor pouštíš přímo, ne když ho někdo importuje.

### Hodnoty a kolekce

```python
VOICES = 4
FADE_TIME = 0.05
PATTERN_NAMES = "ABCDEFGH"
ALL_MIDI_DEVICES = 99
NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "B", "H")
```

Jména VELKÝMI PÍSMENY jsou konstanty (jen zvyk, Python je nehlídá). `None` znamená „nic“.

- **seznam** `[1, 2, 3]`: pořadí, dá se měnit
- **n-tice** `(1, 2, 4)`: jako seznam, ale nejde měnit
- **slovník** `{"A": pattern}`: klíč -> hodnota
- **množina** `set()`: bez pořadí, každý prvek jen jednou (stisknuté tóny v `keys.py`)

**Comprehension** je cyklus zapsaný na jeden řádek, který vyrobí seznam nebo slovník:

```python
self.settings = {param.label: param.default for param in self.PARAMS}
```

Pro každý slider vznikne dvojice popisek -> výchozí hodnota.

### Drobnosti, na které narazíš

- `a // b` je celočíselné dělení, `a % b` zbytek po dělení (hodí se na „dokola“), `divmod(a, b)` vrátí obojí naráz.
- `f"Track {n}"` je f-string, do textu se dosadí hodnota.
- `x if podmínka else y` vybere jednu ze dvou hodnot.
- `seznam[-1]` je poslední prvek, `seznam[1:]` všechno kromě prvního.
- `slovnik.get("klíč", výchozí)` vrátí výchozí hodnotu, když klíč chybí.
- `*seznam` „vysype“ prvky na dané místo: `[*TUNING_PARAMS, LEVEL]`.
- `lambda name=name: self.show_page(name)` je funkce beze jména. `name=name` si zapamatuje hodnotu z téhle otočky cyklu.
- `try: ... except ...:` chytí chybu, aby program nespadl (třeba u poškozeného souboru).
- `raise NotImplementedError` v rodiči znamená „tohle musí napsat potomek“.

### Třídy a objekty

**Třída** je šablona, **objekt** je konkrétní věc podle ní. Každá stopa v písni je objekt třídy `Track`.

```python
class Track:
    def __init__(self, name, channel):
        self.name = name
        self.muted = False
        self.instrument = Instrument(channel)
```

`__init__` se zavolá při `Track("Bass", 2)` a nastaví výchozí stav. `self` je objekt, se kterým se zrovna pracuje.

**Atribut třídy** (napsaný přímo ve třídě, např. `NAME = "Delay"`) mají všechny objekty společný.

### Dědičnost

`class Rack(Stack)` znamená, že Rack umí všechno co Stack a některé metody může přepsat. `super().__init__()` zavolá konstruktor rodiče.

Stack po každé změně volá `self.rebuild()`. Ve Stacku nedělá nic, Rack ji přepíše a propojí zvuk. Vrstvy obrazu (`Painter`) dědí taky od Stacku, takže přidávání a mazání je napsané jen jednou. Rack volá `block.connect(sound)` a je mu jedno, jestli je to filtr nebo oscilátor. Tomu se říká **polymorfismus**.

### Dekorátory

`@dataclass` nad třídou vyrobí sám konstruktor z vyjmenovaných polí, hodí se na třídy, které jen nesou data (`Note`, `Param`). `@cache` si zapamatuje výsledek funkce a podruhé se stejnými argumenty ho vrátí bez počítání (`load_sound_file`).

### Vlákna

**Vlákno** je druhý „pracovník“, který běží souběžně. `player.py` má vlastní vlákno s hodinami, aby noty chodily přesně, i když okno kreslí. Protože obě vlákna sahají na stejné noty, přehrávač prochází kopii seznamu (`list(pattern.notes)`).

---

## 2. pyo

```python
self.server = Server(sr=SAMPLE_RATE, nchnls=2, buffersize=BUFFER_SIZE, duplex=0)
self.server.boot()
self.server.start()
```

Server je „motor“: ve vlastním vlákně pořád dokola počítá další kousek zvuku ze všech pyo objektů. Objekty jdou tvořit až po `boot()`.

**Pyo objekt je signál**, ne číslo: proud 44 100 čísel za sekundu. `Sine(freq=440)` je sinusovka, `SVF(zvuk, freq=1000)` ji filtruje, `.out()` posílá do reproduktorů. Parametr může být číslo i jiný signál.

| Objekt | Co dělá |
|---|---|
| `Sig(x)` | signál s hodnotou x |
| `SigTo(x, time=...)` | totéž, ale k nové hodnotě dojede plynule, takže to necvaká |
| `Mix(..., voices=1)` | sečte signály |
| `InputFader` | „zásuvka“: vstup jde vyměnit za běhu s prolnutím (`setInput`) |
| `Notein`, `MidiAdsr` | příjem MIDI not a obálka noty |
| `LFO`, `Sine`, `Noise` | zdroje zvuku |
| `SVF`, `Delay`, `Freeverb`, `Clip`, `Lookup`, `Interp` | úpravy zvuku |
| `DataTable`, `NewTable`, `SndTable` | tabulka čísel v paměti (křivka, zvuk ze souboru) |
| `TrigEnv`, `TableRec` | přehraje tabulku na povel / nahrává do tabulky |

**Víc hlasů.** `Notein(poly=4)` umí 4 noty naráz a jeho výstup má 4 proudy. Oscilátor, který ho dostane jako frekvenci, se taky rozdělí na 4, takže hraje akordy bez cyklu. `len(signal)` je počet proudů.

**`mul=` a `add=`.** Skoro každý pyo objekt umí výstup vynásobit `mul` a přičíst `add`. Sirens takhle násobí signály (funkce `multiply`), proč ne hvězdičkou je v kapitole 10.

**Objekt žije, dokud na něj něco odkazuje.** Proto se věci ukládají do `self.něco`, jinak by je Python smazal a zvuk by zmizel.

**MIDI** je standard na posílání not. Zpráva má tři čísla: **status** (0x90 nota zapnuta, 0x80 vypnuta, plus kanál), **číslo noty** (0–127, 60 = střední C) a **velocity** (síla úhozu 0–127). Sirens posílá MIDI zprávy i sám sobě, takže klávesnice počítače, přehrávač i MIDI klávesnice jdou do nástroje stejně.

---

## 3. wxPython

| Pojem | Co to je |
|---|---|
| `wx.App`, `MainLoop()` | aplikace a smyčka, která čeká na události |
| `wx.Frame`, `wx.Panel` | okno a obdélník uvnitř okna |
| sizer (`wx.BoxSizer`) | rozvržení: skládá prvky pod sebe nebo vedle sebe |
| událost a `Bind` | „když se stane X, zavolej funkci“ |
| `wx.Timer` | budík, který volá funkci pravidelně |
| `EVT_PAINT`, `Refresh()` | wx chce prvek nakreslit / požádám o překreslení |

Program je řízený událostmi: sám nic nedělá, jen reaguje. Podrobně v kapitole 40.

---

## 4. numpy

numpy počítá s celými poli čísel naráz, bez cyklu v Pythonu a mnohem rychleji.

```python
a = np.zeros(512)
b = a * 2 + 1
```

- Zvuk je pole vzorků mezi -1 a 1.
- Obraz je pole řádky × sloupce × 3 barvy (RGB). Počítá se s čísly 0..1 a na konci se převede na 0..255.
- Pole se indexuje `[řádek, sloupec]` a osa y jde dolů.
- `np.clip(x, 0, 1)` ořízne hodnoty do rozsahu.

**Doznívání.** Hodnota se každý snímek vynásobí číslem menším než 1, takže plynule klesá k nule místo skoku. Příklad je úder v `sirens/visual/features.py` (`self.beat *= BEAT_FADE`). Čím blíž k 1, tím pomaleji doznívá.

---

## 5. Zvuk bez hudební teorie

- **Zvuk** je chvění vzduchu, v počítači řada **vzorků**. Co je mimo -1..1, se ořízne a chrčí.
- **Vzorkovací frekvence** 44 100 Hz: tolik vzorků za sekundu. **Buffer** 512 vzorků je kousek, který server spočítá naráz. Menší buffer znamená menší zpoždění a větší zátěž.
- **Frekvence** (Hz) = kolikrát za sekundu se vlna zopakuje = jak vysoko tón zní. Dvojnásobek je o **oktávu** výš.
- **Půltón** je nejmenší krok na klaviatuře, 12 půltónů je oktáva, 100 centů je půltón.
- **MIDI číslo noty**: +1 je o půltón výš, +12 o oktávu. Na frekvenci: `f = 440 · 2^((n − 69) / 12)`.
- **Amplituda** = velikost chvění = hlasitost. **dB** je hlasitost v logaritmickém měřítku, -6 dB je zhruba poloviční amplituda.
- **Tón** je pravidelná vlna a má výšku, **šum** jsou náhodná čísla bez výšky.
- **Tvar vlny** určuje barvu: sinus je měkký, pila ostrá, obdélník dutý.
- **Spektrum** říká, kolik je ve zvuku kterých frekvencí (DFT, kapitola 30).
- **Obálka (ADSR)** je změna hlasitosti noty v čase.
- **Tempo (BPM)** = dob za minutu. **Takt** = 4 doby.

---

## Co se může ptát u zkoušky

**Co je třída a co objekt?** Třída je šablona, objekt konkrétní věc podle ní (`Track` a jedna stopa).

**K čemu je dědičnost?** Společný kód je napsaný jednou. Rack i Painter dědí správu seznamu ze Stacku, všechny bloky dědí od `Block`.

**Čím se liší pyo objekt od čísla?** Je to signál, který server počítá pořád. Python jen propojuje objekty a mění parametry.

**Co je MIDI zpráva?** Status s kanálem, číslo noty a velocity.

**Proč `SigTo` a ne skok hodnoty?** Skok uprostřed vlny je slyšet jako cvaknutí.

**Co je frekvence a oktáva?** Počet kmitů za sekundu, oktáva je její zdvojnásobení.

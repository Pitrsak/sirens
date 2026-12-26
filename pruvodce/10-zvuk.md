# 10 — Zvuk: engine, nástroj, rack, bloky

| Soubor v `sirens/audio/` | Co v něm je |
|---|---|
| `signals.py` | drobné pomůcky nad pyo a `Crossfader` |
| `engine.py` | `AudioEngine`: server, výstup, posílání not |
| `instrument.py` | `Instrument`: nástroj jedné stopy |
| `rack.py` | `Rack`: bloky jednoho nástroje |
| `block.py` | `Block`: základ všech bloků |
| `sources.py` | Oscillator, Noise, Piano, Sampler |
| `effects.py` | Filter, Distortion, Bitcrush, Delay, Reverb |

## Kde to v aplikaci uslyšíš

Na záložce **Sound** je v pravém panelu nahoře skupina **Output** (slider **Master** a přepínač **Keys: Play / Hold**), pod ní **Track** a **Preset**, obálka **Envelope** (Attack, Decay, Sustain, Release, Volume) a bloky racku s tlačítky **Off / On, Up, Down, Remove** (Sampler má i **Load**). Dole je **Add block**. Pod spektrem je cesta zvuku textem, např. `Oscillator + Noise → Filter`. Hraje se klávesami od A po K nebo myší na klaviatuře.

Zkus si: na prázdné stopě Add block → Oscillator a zahraj. Pak přidej Filter a stáhni Cutoff, pak Delay.

## Jak to spolu souvisí

```
klávesnice, přehrávač, MIDI klávesnice -> MIDI zpráva na kanál stopy (1..8)

Instrument (jeden na stopu)
  Notein (4 hlasy) -> frequency, key_pressed, velocity
  MidiAdsr(velocity) -> envelope
  Rack: Oscillator -> + Noise -> Filter -> Delay
  Crossfader -> krát Volume -> output

AudioEngine (jeden)
  Crossfader(výstupy stop) -> krát Master -> Clip -> Pan -> reproduktory
                |
                +-> Analyzer
```

Noty jsou vždycky MIDI zprávy, takže nástroj neví, kdo hraje. Každý nástroj má 4 hlasy (`VOICES`), každá nota je samostatný signál, dokud je nějaký efekt nesečte. Hlasy se počítají pořád, i v tichu, proto jsou jen 4.

---

## `signals.py`: pomůcky

```python
def smooth(value):
    return SigTo(value, time=SMOOTH_TIME, init=value)


def multiply(signal, by):
    return Sig(signal, mul=by)


def keep_forever(table):
    KEPT_TABLES.append(table)
    return table
```

- `smooth` vyrobí hodnotu, která se při změně (`.value = ...`) posune plynule za 30 ms. Skok by cvakl. `init` je počáteční hodnota, jinak by začínala od nuly.
- `multiply` násobí signály přes `mul=`. Obyčejné `signal * by` pyo nechá připojené k levému objektu, takže by části přestavěného zvuku běžely dál.
- `keep_forever` uloží tabulku do seznamu, který žije celý běh programu. Pyo čte tabulky ze zvukového vlákna a spadne, když tabulka zmizí.

### `Crossfader`

Vymění hrající zvuk bez lupnutí. Používá ho nástroj (při změně racku) i engine (při změně stop).

```python
    def play(self, sound):
        self.forget_old_sounds()
        self.old_sounds.append((time.monotonic(), self.current_sound))
        if sound is None:
            self.current_sound = Sig(0)
        else:
            self.current_sound = Mix(sound, voices=1)
        self.output.setInput(self.current_sound, fadetime=FADE_TIME)
```

`output` je `InputFader`: 50 ms prolíná ze starého zvuku na nový. `Mix(..., voices=1)` sečte všechno do jednoho kanálu, `None` znamená ticho.

Seznam `old_sounds` je tu proti pádu. `InputFader` si starý zvuk nedrží a Python by ho smazal uprostřed prolínání. Zároveň by staré zvuky neměly zůstat napořád, protože by je pyo pořád počítal. `forget_old_sounds` proto zahodí ty vyměněné před víc než sekundou. Volá se při každé výměně a navíc každé 2 sekundy z hlavního okna.

## `engine.py`: `AudioEngine`

Konstruktor nastartuje server (`duplex=0` znamená bez mikrofonu, `setMidiInputDevice(99)` poslouchá všechna MIDI zařízení) a postaví pevný výstup:

```python
        self.mixer = Crossfader()
        self.volume = smooth(0.5)
        clipped = Clip(multiply(self.mixer.output, self.volume), min=-1, max=1)
        self.speakers = Pan(clipped, outs=2, pan=0.5).out()
        self.analyzer = Analyzer(self.mixer.output, SAMPLE_RATE)
```

`Clip` je pojistka, aby součet hlasitých stop nepřelezl -1..1. `Pan` rozdělí mono do levého a pravého reproduktoru, `.out()` posílá do zvukové karty. Analyzer bere zvuk **před** sliderem Master, takže obraz reaguje stejně i při tichém poslechu.

```python
    def note_on(self, channel, pitch, velocity=100):
        self.server.addMidiEvent(MIDI_NOTE_ON + channel - 1, pitch, velocity)
```

Status bajt nese typ zprávy (0x90 zapnuta, 0x80 vypnuta) a v dolních 4 bitech kanál, číslovaný od nuly, proto `- 1`. `addMidiEvent` vloží zprávu do pyo, jako by přišla z MIDI klávesnice. Ta skutečná hraje na stopu se svým kanálem, ne na vybranou.

## `instrument.py`: `Instrument`

```python
        notes = Notein(poly=VOICES, scale=1, channel=channel)
        self.frequency = notes["pitch"]
        self.key_pressed = notes["trigon"]
        self.envelope = MidiAdsr(notes["velocity"], attack=self.get("Attack"), decay=self.get("Decay"),
                                 sustain=self.get("Sustain"), release=self.get("Release"))
```

`Notein` poslouchá noty na jednom kanálu. `scale=1` vrací výšku rovnou v Hz. Každý ze tří signálů má 4 proudy:

- `frequency`: frekvence noty
- `key_pressed`: krátký impuls ve chvíli stisku, spouští pokles výšky, piano a sampler
- `velocity`: síla úhozu, po puštění klávesy 0

**Obálka ADSR** (`MidiAdsr`) je signál 0..1 pro každý hlas. **Attack** je náběh, **Decay** pokles na úroveň **Sustain**, kterou nota drží, dokud je klávesa dole, a **Release** doznění po puštění. Zdroje kromě Sampleru obálkou násobí hlasitost, takže bez not je ticho.

Výstup je `multiply(self.crossfader.output, self.volume)`. Slidery volají `Instrument.set`, ten hodnotu uloží do `settings` a přepíše ji v obálce a hlasitosti.

`Instrument` dědí od `Adjustable` (`sirens/param.py`). `PARAMS` je seznam objektů `Param` (popisek, meze, výchozí hodnota, jednotka, `logarithmic`, nápověda), ze kterého okno samo vyrobí slidery.

## `rack.py`: `Rack`

```python
    def rebuild(self):
        sound = None
        for block in self.items:
            if block.enabled:
                sound = block.connect(sound)
        self.instrument.play(sound)
```

Tohle je jádro. `sound` je to, co zrovna teče rackem. Každý zapnutý blok dostane zvuk shora a vrátí, co teče dál. Co vyteče z posledního, jde do nástroje. Pro rack Oscillator, Noise, Filter tedy vznikne filtr(oscilátor + šum).

`rebuild` se volá po každém přidání, smazání, posunu a vypnutí (`sirens/stack.py`). `create` je přepsaná, protože blok potřebuje svůj nástroj: `block_class(self.instrument)`. `describe` skládá text cesty, před zdrojem dává `+`, před efektem `→`. `ALL_BLOCKS` je seznam tříd pro menu Add block.

## `block.py`: `Block`

```python
        self.sliders = {label: smooth(value) for label, value in self.settings.items()}

    def set(self, label, value):
        super().set(label, value)
        self.sliders[label].value = value
```

Každý slider bloku existuje dvakrát: jako číslo v `settings` (pro ukládání) a jako plynulý signál v `sliders`, který jde rovnou zapojit do pyo objektu. `IS_SOURCE` říká, jestli je blok zdroj nebo efekt. `connect` musí napsat potomek. `extra` a `load_extra` používá jen Sampler na cestu k souboru.

## `sources.py`: zdroje

### `SourceBlock`

```python
    def loudness(self):
        return multiply(self.instrument.envelope, self.sliders["Level"])

    def connect(self, sound_above):
        if sound_above is None:
            return self.sound
        return Mix([sound_above, self.sound], voices=len(self.sound))
```

Zdroj svůj zvuk **přičte** k tomu, co teče shora. `voices=len(self.sound)` sečte hlas 1 s hlasem 1 atd., takže noty zůstanou oddělené a filtr pod tím je může zpracovat každou zvlášť.

`fall_after_key_press(seconds)` při každém stisku jednou projede křivku `falling_curve` (z 1 do 0, exponenciála e^(-6x)) za daný čas.

### Výška: `TunedSourceBlock`

Společný rodič Oscillatoru a Piana se slidery Octave a Detune:

```python
    def tuning_ratio(self):
        semitones = 12 * self.get("Octave") + self.get("Detune") / CENTS_IN_SEMITONE
        return semitones_to_ratio(semitones)
```

`semitones_to_ratio` je `2 ** (semitones / 12)`: o 12 půltónů výš = dvojnásobná frekvence. Výsledný poměr násobí frekvenci noty.

### `OscillatorBlock`

Pyo `LFO` s tvary Sine, Saw, Square, Triangle (`PYO_WAVE_NUMBERS` jsou jejich čísla v pyo). `Brightness` je ostrost vlny (`sharp`), Sine je čistý sinus jen při Brightness 0. Tvar se nedá zadat signálem, proto ho `set` přepíná přímo přes `self.sound.type`.

**Pitch drop:** nota začne výš a rychle spadne na svou výšku (kopák, laser).

```python
        falling = self.fall_after_key_press(self.sliders["Drop time"])
        pitch_bend = Sig(falling, mul=self.drop_size, add=1)
```

`pitch_bend = 1 + drop_size * falling`, kde `drop_size` je `2^(půltóny/12) - 1`. Při Pitch drop 12 nota začíná na dvojnásobku frekvence a končí na jednonásobku.

### `NoiseBlock`

Bílý šum: náhodná čísla se všemi frekvencemi naráz. Výšku nemá, používá jen obálku. Na hi-hat, snare, vítr.

### `PianoBlock`

Struna po úderu kmitá na základní frekvenci f i na násobcích 2f, 3f... (alikvoty). Blok sečte 8 sinusovek, každou pro jednu alikvotu (aditivní syntéza).

```python
    def make_overtone(self, n):
        ringing = self.fall_after_key_press(multiply(self.sliders["Ring"], 1 / n))
        loudness = multiply(multiply(self.loudness(), self.strengths[n]), ringing)
        return Sine(freq=multiply(self.frequency, self.ratios[n]), mul=loudness)

    def strength_of(self, n):
        return self.get("Brightness") ** (n - 1)

    def ratio_of(self, n):
        stiffness = self.get("Stiffness") * self.MAX_STIFFNESS
        return n * math.sqrt(1 + stiffness * n ** 2)
```

1. **Doznívání:** n-tá alikvota zní `Ring / n` sekund. Vyšší zmizí dřív, tón začne jasný a měkne.
2. **Barva:** hlasitost `Brightness^(n-1)`, při 0,5 tedy 1; 0,5; 0,25; ...
3. **Tuhost struny:** skutečná struna je tuhá, alikvoty leží o kousek výš než přesné násobky: `n * sqrt(1 + B * n²)`. Tím to zní víc jako klavír.

Obálka nástroje platí i tady, takže puštění klávesy tón utne. Pro klavír proto dej vysoký Sustain. Preset je v `assets/presets/keys/piano.json`.

### `SamplerBlock`

Přehraje zvukový soubor při každé notě.

```python
        speed = Max(self.instrument.frequency, 1) / self.MIDDLE_C_HZ * self.pitch_shift
        return TrigEnv(self.instrument.key_pressed, table, dur=table.getDur() / speed,
                       mul=self.sliders["Level"])
```

`TrigEnv` přehraje tabulku jednou za čas `dur`, a v tabulce tu je celý zvuk. Na středním C je rychlost 1, o oktávu výš 2, takže soubor hraje za poloviční čas a zní o oktávu výš. `Max(..., 1)` brání dělení nulou před první notou.

Sampler nepoužívá obálku, soubor dohraje celý i po puštění klávesy (síla úhozu se na něm neprojeví). `load` postaví nový přehrávač a zavolá `rack.rebuild()`. `load_sound_file` má `@cache`, takže stejný soubor se čte jen jednou, a bere jen první kanál (`chnl=0`).

## `effects.py`: efekty

```python
    def connect(self, sound_above):
        if sound_above is None:
            return None
        return self.process(sound_above)
```

Efekt to, co teče shora, **zpracuje**. Bez vstupu nevydá nic. Při každé přestavbě racku se jeho pyo objekty vyrobí znovu.

### `FilterBlock`

Filtr propustí jen část frekvencí: **Low-pass** hloubky, **High-pass** výšky, **Band-pass** pásmo kolem **Cutoff**. **Resonance** zesílí frekvence přímo u Cutoff. Je to pyo `SVF`, jeho typ jde od 0 (LP) přes 0,5 (BP) do 1 (HP), proto `Mode / 2`.

```python
        wobble = Sine(freq=self.sliders["Wobble rate"], mul=self.sliders["Wobble"], add=1)
        cutoff = multiply(wobble, self.sliders["Cutoff"])
        envelope = self.instrument.envelope
        voices_are_separate = len(sound) == len(envelope)
        if voices_are_separate:
            opening = Sig(envelope, mul=multiply(self.sliders["Envelope"], 8), add=1)
            cutoff = multiply(cutoff, opening)
```

- **Wobble:** pomalý sinus kolem 1 násobí Cutoff, filtr se rytmicky otevírá a zavírá.
- **Envelope:** Cutoff se násobí `1 + 8 * Envelope * obálka`. Po stisku se filtr otevře až 9x výš a pak zavírá (pluck, wah). Funguje jen, když jsou hlasy ještě oddělené, tedy nad filtrem není Delay ani Reverb.

Cutoff se nakonec ořízne na 20–7350 Hz (šestina vzorkovací frekvence), výš je pyo `SVF` nestabilní. Resonance se ořízne na 1–10: starší uložené písně mají hodnotu pod 1 a tam by byl filtr taky nestabilní.

### `ShaperBlock`: vlastní křivka

Vlastní zpracování signálu (waveshaping): každý vzorek x projde funkcí y = curve(x).

```python
        for i in range(self.CURVE_POINTS):
            x = 2 * i / (self.CURVE_POINTS - 1) - 1
            points.append(self.curve(x, amount))
        self.table.replace(points)

    def process(self, sound):
        shaped = Lookup(self.table, index=Clip(sound, -1, 1))
        return Interp(sound, shaped, interp=self.sliders["Mix"])
```

Křivku spočítáme sami pro 4096 hodnot x od -1 do 1. `Lookup` pak pro každý vzorek jen najde hodnotu v tabulce, protože počítat funkci v Pythonu pro každý vzorek by nestíhalo. `Interp` míchá původní a upravený zvuk podle **Mix**. Tabulka se přepočítá jen po pohybu slideru, který mění tvar (`CURVE_SLIDER`).

**Distortion:**

```python
        return math.tanh(drive * x) / math.tanh(drive)
```

Vlnu zesílíme a `tanh` ji u ±1 zaobleně stlačí. Zploštělé vrcholy přidají vyšší frekvence, zvuk je drsnější. Dělení `tanh(drive)` drží maximum na 1.

**Bitcrush:**

```python
        levels_per_side = 2 ** bits / 2
        return round(x * levels_per_side) / levels_per_side
```

Vzorek smí mít jen několik úrovní a zaokrouhlí se na nejbližší. Z hladké vlny jsou schody. Bits 4 dá 8 úrovní na každou stranu od nuly.

### Delay a Reverb

Oba nejdřív sečtou hlasy (`Mix(sound, voices=1)`), protože ozvěna a dozvuk stačí jedny pro všechny noty.

- **Delay:** pyo `Delay` zpozdí zvuk o **Time** a část (**Feedback**) pošle zpátky na vstup, ozvěny slábnou. K originálu se přičtou krát **Mix**. Paměť je na 2 s (`MAX_SECONDS`).
- **Reverb:** pyo `Freeverb`, dozvuk místnosti. **Size** délka, **Damping** jak rychle mizí výšky, **Mix** poměr.

## Co počítáme sami

| Kde | Co |
|---|---|
| `ShaperBlock.draw_curve` | přenosová křivka do tabulky |
| `DistortionBlock.curve`, `BitcrushBlock.curve` | tanh zkreslení, kvantování |
| `falling_curve` | exponenciální pokles, upravený, aby skončil přesně v 0 |
| `tuning_ratio`, `pitch_bend` | frekvence: nota krát poměr ladění krát pokles |
| `PianoBlock` | alikvoty, jejich hlasitost a doznívání |
| `SamplerBlock.make_player` | změna výšky rychlostí přehrávání |
| `FilterBlock.process` | modulace cutoffu wobblem a obálkou |

Z pyo jsou hotové oscilátory, šum, filtr, Delay a Freeverb.

---

## Co se může ptát u zkoušky

**1. Co se stane od klávesy po zvuk?** `engine.note_on` pošle MIDI zprávu na kanál stopy. `Notein` dá notě hlas a vydá frekvenci, impuls a sílu, `MidiAdsr` z ní udělá obálku. Bloky vyrobí a upraví signál, nástroj sečte hlasy a vynásobí Volume, engine sečte stopy, vynásobí Master, ořízne a pošle do reproduktorů.

**2. Jaký je rozdíl mezi zdrojem a efektem?** Zdroj svůj zvuk přičte k tomu, co teče shora, efekt to zpracuje.

**3. Proč jsou hodnoty sliderů `SigTo`?** Jdou zapojit přímo do pyo objektů a mění se plynule, bez cvaknutí.

**4. Jak funguje Distortion a co je na něm vaše?** tanh(drive · x) / tanh(drive), křivku počítáme sami do tabulky, pyo jen vyhledává.

**5. Proč `multiply` a ne `*`?** `a * b` zůstane připojené k `a`, takže by po přestavbě racku staré části běžely dál.

**6. K čemu jsou `old_sounds` a `keep_forever`?** Proti pádům. Zvukové vlákno čte data souběžně s Pythonem, takže starý zvuk nesmí zmizet během prolínání a tabulka vůbec.

**7. Jak se počítá výška s Octave a Detune?** Frekvence noty krát `2^((12·octave + detune/100) / 12)`.

**8. Jak Sampler hraje v jiné výšce?** Přehraje soubor rychleji nebo pomaleji.

**9. Proč Delay sčítá hlasy a Filter ne?** Filter má mít pro každou notu vlastní obálku, ozvěna stačí jedna.

**10. Proč je analýza před sliderem Master?** Aby osciloskop a obraz nezávisely na tom, jak hlasitě posloucháš.

**11. Co je ADSR?** Attack, Decay, Sustain, Release: průběh hlasitosti noty.

**12. Kolik not najednou zahraje jedna stopa?** Čtyři (`VOICES`).

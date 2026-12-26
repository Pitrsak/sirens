# 20 — Data aplikace, píseň, přehrávač, ukládání

Data a logika pod okny: `sirens/param.py`, `stack.py`, `notes.py`, `song.py`, `audio/player.py` a `session.py`. V aplikaci je to záložka **Song**, tlačítko **Play / Stop** (nebo mezerník), **Save / Open** v liště a presety na záložce Sound.

```
Song                      tempo, bars
 └─ tracks                až 8 stop
      ├─ instrument       nástroj stopy, MIDI kanál 1..8
      ├─ patterns         "A" až "H", v každém seznam not Note(step, pitch, length, velocity)
      ├─ current          pattern, který se upravuje
      └─ arrangement      časová osa: číslo taktu -> jméno patternu
```

## `param.py`: slidery

Bloky zvuku, vrstvy obrazu i nástroj mají slidery. Každý jen **popíše**, jaké má (`PARAMS`), a okno je vyrobí jedním společným kódem.

`Param` je dataclass: `label`, `low`, `high`, `default`, `unit`, `step` (skoky), `logarithmic`, `choices`, `help`.

- `position_of` a `value_at` převádějí mezi hodnotou a polohou slideru (0 až 1). U logaritmického slideru (frekvence, časy) jde jemně nastavit malé hodnoty a přitom dojet na velké.
- `closest_allowed` zaokrouhlí na krok a ořízne do mezí.
- `choice(...)` je zkratka pro volbu z možností. Hodnota je číslo vybrané možnosti (0 = první).

`Adjustable` je základ všeho se slidery: drží slovník `settings` (popisek -> hodnota) a má `get`, `set`, `load_settings`. `load_settings` nastaví jen slidery, které věc opravdu má. Potomci si `set` přepíšou, aby se změna projevila ve zvuku.

## `stack.py` a `notes.py`

`Stack` je seznam prvků pod sebou s `add`, `remove`, `clear`, `toggle`, `move_up`, `move_down`. Po každé změně volá `rebuild`. `Rack` ji přepisuje a propojuje zvuk, `Painter` nechává prázdnou. `add` dostává **třídu** (např. `DelayBlock`) a objekt vytvoří sám, takže Stack nemusí znát druhy bloků. `toggle` prvek nesmaže, jen přepne `enabled`.

`notes.py`: `note_name(60)` vrátí `C4`, `is_black_key` pozná černou klávesu. `H` je české značení.

## `song.py`: píseň jako data

### Čas

- **Doba** je jedno ťuknutí do rytmu, **tempo** je počet dob za minutu.
- **Takt** jsou 4 doby. Takty na ose se číslují od 0 (na obrazovce od 1).
- **Krok** je políčko mřížky, 16 na takt (šestnáctina).
- **Tik** je nejmenší jednotka přehrávače, 48 na takt, tedy 3 na krok.

### `Note` a `Pattern`

`Note` má `step` (začátek v krocích), `pitch` (MIDI číslo), `length` (délka v krocích) a `velocity` (síla, výchozí 100).

`Pattern` je kus hudby na 1, 2 nebo 4 takty (`bars`) se seznamem `notes`.

- `steps()` je počet políček, `ticks()` délka v ticích.
- `note_at(step, pitch)` najde notu, která na políčku zní.
- `set_bars` při zkrácení smaže noty, které začínají za koncem.

### `Track`

Stopa má jméno, `muted`, vlastní `Instrument`, osm patternů, `current`, `arrangement` a `view_low` (jen kam je odrolovaná mřížka).

```python
    def pattern_at_bar(self, bar):
        name = self.arrangement.get(bar)
        if name is None:
            return None, 0
        first_bar = bar
        while self.arrangement.get(first_bar - 1) == name:
            first_bar -= 1
        pattern = self.patterns[name]
        return pattern, (bar - first_bar) % pattern.bars
```

Odpovídá na otázku „co stopa hraje v tomhle taktu a kolikátý takt patternu to je“. Smyčka couvá na začátek souvislého úseku. Zbytek po dělení pak pattern opakuje dokola: 2taktový pattern položený na takty 4–7 hraje v taktu 6 znovu svůj první takt.

### `Song`

Drží `tempo` (110), `bars` (délka osy, 32) a `tracks`.

- `add_track` dá nové stopě první volný MIDI kanál 1–8. Když žádný není, vrátí `None`.
- `remove_track` vyprázdní rack (nástroj ztichne) a stopu odstraní.
- `used_bars` je číslo posledního obsazeného taktu + 1, nejméně 1. Takty za koncem písně se nepočítají, ale zůstanou uložené.
- `seconds` je délka celé osy, `outputs` zvukové výstupy nástrojů pro engine.

## `player.py`: přehrávač

Hodiny, které 48x za takt tiknou a pošlou noty, které mají začít nebo skončit.

Režim `mode` je **Loop** (každá stopa dokola hraje svůj právě upravovaný pattern) nebo **Song** (hraje se časová osa od `start_bar`, které se nastaví klikem na čísla taktů). `next_tick` je tik, který se zahraje příště, `playing_tick` ten, který právě hraje (podle něj okno kreslí ukazatel). `sounding_notes` jsou noty, které čekají na vypnutí.

### Vlákno a přesný čas

```python
    def run_clock(self):
        next_tick_time = time.perf_counter()
        while self.playing:
            self.play_tick()
            next_tick_time += self.seconds_per_tick()
            time.sleep(max(0, next_tick_time - time.perf_counter()))
```

Hodiny běží ve vlastním vlákně, protože časovač okna se zpožďuje, když se kreslí. Čas dalšího tiku se počítá od **minulého plánovaného** času, ne od „teď“, takže se drobná zpoždění nesčítají. `perf_counter` jsou přesné hodiny na krátké úseky.

`seconds_per_tick` je `60 / tempo` (doba) krát 4 doby děleno 48 tiky. Při tempu 120 asi 42 ms. Tempo se čte při každém tiku, změna se projeví hned.

`play` spustí vlákno (`daemon=True` nebrání ukončení programu). `stop` nastaví `playing = False`, počká na vlákno (`join`) a vypne všechny znějící noty, jinak by zněly dál.

### Jeden tik

```python
    def play_tick(self):
        self.end_finished_notes()
        if self.next_tick >= self.end_tick():
            self.next_tick = self.first_tick()
        for track in self.song.tracks:
            if not track.muted:
                self.start_notes(track)
        self.playing_tick = self.next_tick
        self.next_tick += 1
```

1. `end_finished_notes` ubere každé znějící notě tik a při nule pošle `note_off`. Je první, protože stejná výška může na jednom tiku skončit i začít.
2. Na konci se skočí na začátek. `end_tick` je v Loop délka nejdelšího upravovaného patternu, v Song konec posledního obsazeného taktu.
3. Neztlumené stopy spustí noty.

`pattern_and_tick` určí, co stopa hraje: v Loop `next_tick % pattern.ticks()` (kratší pattern se opakuje), v Song přes `pattern_at_bar`. `start_notes` pak spustí noty, pro které `note.step * TICKS_PER_STEP` je právě tenhle tik, a zapíše `SoundingNote` s počtem tiků do konce. Prochází kopii `list(pattern.notes)`, protože uživatel může zrovna klikat do mřížky.

## `session.py`: ukládání

**JSON** je textový formát, který vypadá skoro jako slovníky a seznamy v Pythonu. Klíče v něm musí být text, proto se takty ukládají jako `"3"` a při načtení se převádějí `int(bar)`.

Ukládá se jen to, co vytvořil uživatel. Pyo objekty se při načtení postaví znovu.

- `capture` posbírá tempo, délku, stopy a vrstvy obrazu.
- `capture_sound` je zvuk stopy: `"instrument"` (obálka a Volume) a `"blocks"` (jméno, hodnoty, `extra`, `enabled`).
- Nedotčené patterny (`is_untouched`) se neukládají. Noty jsou seřazené a zapsané jako slovníky (`asdict`).

`restore` postaví aplikaci ze slovníku: smaže stopy (prochází kopii seznamu, protože z něj maže), nastaví tempo a délku, vytvoří stopy a vrstvy. Prázdný slovník dá novou píseň s jednou stopou, slovník bez `"tracks"` odmítne. Blok nebo vrstva s neznámým jménem se vynechá. `restore_note` umí i starší zápis noty jako seznam.

`restore_sound` vyprázdní rack, přidá bloky podle jmen (`BLOCKS_BY_NAME`) a nakonec zavolá `rebuild`, protože některé mohly být uložené vypnuté.

`duplicate_track` stopu převede na slovník a načte ho do nové. Časová osa zůstane prázdná, jinak by kopie jen hrála přes originál.

### Zápis do souboru

```python
    path.parent.mkdir(parents=True, exist_ok=True)
    unfinished = path.with_suffix(".tmp")
    unfinished.write_text(json.dumps(rounded(data), indent=2), encoding="utf-8")
    os.replace(unfinished, path)
```

Nejdřív se zapíše dočasný soubor a ten se jedním krokem přejmenuje. Když program spadne uprostřed zápisu, starý soubor zůstane celý. `rounded` zkrátí desetinná čísla na 4 místa, aby byl soubor čitelný.

### Preset a autosave

**Preset** je `capture_sound` jedné stopy v souboru, bez not, takže jde nahrát do jakékoli stopy. Tlačítka jsou na záložce Sound (`sirens/ui/sound_page.py`), stejné funkce používá **Copy sound / Paste sound**. Soubory jsou v `assets/presets`.

**Autosave** řídí hlavní okno: každé 2 sekundy a při zavření zapíše práci do `~/.sirens/autosave.json`, jen když se změnila, a při startu ji načte. Když se nepodaří otevřít soubor přes Open (`BROKEN_FILE_ERRORS`), okno vrátí předchozí stav.

---

## Co se může ptát u zkoušky

**1. Proč 48 tiků na takt?** Krok jsou 3 tiky. Noty začínají jen na krocích, ale Stop čeká, až doběhne právě rozběhnutý tik, takže s kratším tikem zareaguje rychleji.

**2. Jak se spočítá délka tiku?** `60 / tempo * 4 / 48` sekund, počítá se při každém tiku znovu.

**3. Proč vlastní vlákno a ne časovač okna?** Časovač kolísá podle překreslování a rytmus by nebyl pravidelný.

**4. Jak to, že rytmus neujíždí?** Další čas se přičítá k plánovanému, ne k aktuálnímu, zpoždění se nesčítají.

**5. Jak přehrávač pozná, kdy notu vypnout?** Pamatuje si u ní, kolik tiků zbývá, a každý tik jeden ubere.

**6. Co když program spadne při ukládání?** Zapisuje se do `.tmp` a až hotový soubor nahradí starý.

**7. Proč jsou takty v JSON jako text?** JSON nedovoluje jiné klíče než text.

**8. Jak funguje Duplicate?** Uloží stopu do slovníku a načte ji do nové stopy.

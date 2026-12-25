# 30 — Obraz

Tahle kapitola je o části aplikace, která se na zvuk „dívá“ a podle něj kreslí. Sama nic nehraje. Vezme právě znějící zvuk, zjistí o něm pár čísel (jak je hlasitý, kolik je v něm basů, jestli právě udeřil buben) a podle nich kreslí obraz na záložce **Visual** a přes celou obrazovku (Fullscreen). Stejný analyzátor počítá i osciloskop a spektrum na záložce **Sound**.

| Soubor | Co dělá |
|---|---|
| `sirens/audio/analyzer.py` | nahrává kousky zvuku, počítá spektrum (vlastní DFT), tvar vlny, hlasitost a sílu pásem |
| `sirens/visual/features.py` | z analyzátoru udělá čísla 0..1 a pozná údery |
| `sirens/visual/layers.py` | vrstvy obrazu: tvary (Ring, Particles) a efekty (Feedback, Mirror, Glow, Warp) |
| `sirens/visual/painter.py` | projde vrstvy a složí z nich snímek |

## Cesta od časovače k obrázku

Tohle je dobré umět říct zpaměti. Časovač v hlavním okně tikne 30x za sekundu (`sirens/ui/main_frame.py`, `MainFrame.on_timer`):

1. `analyzer.update()` se podívá, jestli je nahraný nový kousek zvuku. Když ano, spočítá z něj spektrum.
2. Když je vidět záložka Visual nebo je otevřený Fullscreen, zavolá se `VisualPage.update`.
3. Ta zavolá `Painter.render(analyzer, seconds_passed)`.
4. `render` nejdřív přepočítá čísla o zvuku (`SoundFeatures.update`) a potom projde zapnuté vrstvy shora dolů. Každá dostane obraz a vrátí upravený.
5. Hotový snímek (pole 360 x 640 x 3, čísla 0..255) dostane `PictureView.show` na záložce, případně `FullscreenView.show` na celé obrazovce. Z pole se udělá `wx.Bitmap` (`to_bitmap`) a prvek se překreslí.

## 1. Analyzátor (`sirens/audio/analyzer.py`)

### Pojmy

- **Vzorek** je jedno číslo zvuku mezi -1 a 1. Vzorků je 44 100 za sekundu.
- **Frekvence** říká, kolikrát za sekundu se vlna zopakuje (Hz). Basy jsou nízké frekvence, výšky vysoké.
- **numpy** je knihovna na počítání s celými poli čísel naráz. Hotové spektrum z ní nebereme, používáme ji jako rychlou kalkulačku.

### Nahrávání (`Analyzer.__init__`, `Analyzer.update`)

```python
self.table = NewTable(length=RECORDING_SAMPLES / sample_rate)
self.recorder = TableRec(sound, self.table, fadetime=0).play()
self.recording_ready = False
self.when_full = TrigFunc(self.recorder["trig"], self.mark_ready)
```

`NewTable` je prázdná tabulka na 2048 vzorků (asi 46 ms), délku chce v sekundách. `TableRec` do ní nahrává součet všech nástrojů ještě před hlavní hlasitostí, takže grafy nezávisí na tom, jak potichu posloucháš. Když je tabulka plná, pošle signál a `TrigFunc` zavolá `mark_ready`, které jen nastaví příznak.

Proč ne počítat hned: `mark_ready` volá pyo, které počítá zvuk ve vlastním vlákně. Delší práce by tam mohla zvuk zadrhnout. Spektrum se proto počítá až v `update`, které volá časovač okna. `update` si vezme vzorky, pustí nahrávání znovu a vrátí `True`. Když nová nahrávka ještě není, vrátí `False`. Nahrávka trvá déle (46 ms) než jeden tik časovače (33 ms), takže nové spektrum nepřijde v každém snímku.

### Vlastní DFT

**Spektrum** je tabulka „frekvence → jak silně v tom zvuku je“. Každý zvuk jde rozložit na součet sinusovek a spektrum říká, jak silná je která.

**DFT** (diskrétní Fourierova transformace) ho spočítá z úseku vzorků:

```
X[k] = suma přes n od 0 do N-1 z  x[n] * w[n] * e^(-j * 2π * k * n / N)
```

`x[n]` je n-tý vzorek, `w[n]` okno (níže), `N` počet vzorků (2048) a `k` číslo frekvence. `2π` radiánů je jedna celá vlna. Lidsky: pro každé `k` vezmeme vlnu, která se do úseku vejde přesně `k`-krát, vynásobíme ji se zvukem vzorek po vzorku a sečteme. Když ve zvuku ta frekvence je, součiny se nasčítají do velkého čísla. Když není, kladné a záporné se vyruší a vyjde skoro nula.

`j` je imaginární jednotka. Platí `e^(-jφ) = cos φ - j sin φ`, takže místo komplexních čísel stačí dva součty: jeden s kosinem (reálná část) a jeden se sinem (imaginární část). Dva jsou potřeba proto, že vlna ve zvuku může být libovolně posunutá a jen kosinus by posunutou vlnu neviděl.

**Koš** (bin) `k` odpovídá frekvenci `k * sample_rate / N`. Koše jsou po 44100 / 2048 = 21,5 Hz. Počítáme jen první polovinu (`k` od 0 do 1023), protože u obyčejného (reálného) signálu je druhá polovina zrcadlem první.

Kosiny a sinusy nezávisí na zvuku, takže je `prepare_dft` spočítá jednou při startu:

```python
n = np.arange(size)
k = np.arange(size // 2).reshape(-1, 1)
angles = 2 * np.pi * k * n / size
self.cos_waves = np.cos(angles).astype(np.float32)
self.sin_waves = np.sin(angles).astype(np.float32)
self.window = (0.5 - 0.5 * np.cos(2 * np.pi * n / (size - 1))).astype(np.float32)
```

`reshape(-1, 1)` udělá z řady `k` sloupec. Sloupec krát řádek dá v numpy celou tabulku 1024 x 2048: každý řádek je jedna frekvence. Samotná transformace (`Analyzer.dft`) je pak krátká:

```python
windowed = samples * self.window
real = self.cos_waves @ windowed
imaginary = -(self.sin_waves @ windowed)
return 2 * np.sqrt(real ** 2 + imaginary ** 2) / self.window.sum()
```

`@` je násobení matice vektorem: každý řádek se vynásobí se zvukem prvek po prvku a sečte. To je přesně ta suma, pro všechny frekvence naráz. `sqrt(real² + imaginary²)` je velikost komplexního čísla (Pythagoras). Vynásobením `2 / součet okna` se výsledek přepočítá zpátky na amplitudu, takže sinusovka se silou 0,5 ukáže ve svém koši 0,5.

**Okno (Hann).** Úsek je ze zvuku vystřižený natvrdo, takže na krajích vznikne skok. Ten by se ve spektru ukázal jako falešné frekvence okolo té pravé (**prosakování**, leakage). Proto úsek vynásobíme „kopečkem“, který je na krajích nula a uprostřed jedna.

**FFT** je rychlý algoritmus, který dá stejný výsledek jako DFT. Nepoužíváme ho, počítáme podle definice. Je to pomalejší, ale pro 2048 vzorků to stačí a je vidět, co se děje.

### Decibely a pomalé klesání (`update_spectrum`)

```python
new_spectrum = np.maximum(to_db(self.dft(self.samples)), SILENCE_DB)
self.spectrum = np.maximum(new_spectrum, self.spectrum - FALL_DB)
```

`to_db` je `20 * log10(amplituda)`. Ucho vnímá hlasitost v násobcích, proto decibely: amplituda 1 je 0 dB, 0,5 asi -6 dB, 0,1 je -20 dB. Cokoli tišší než -90 dB se bere jako ticho.

Druhý řádek vezme pro každý koš buď novou hodnotu, nebo tu minulou sníženou o 2,5 dB, podle toho, co je větší. Nahoru tedy spektrum skočí hned a dolů padá pomalu, takže neblikne.

### Osciloskop, hlasitost, pásma

`scope` vrací 512 vzorků k nakreslení. Kdyby výřez začínal pokaždé jinde, vlna by na obrazovce ujížděla. Proto začíná tam, kde jde vlna přes nulu nahoru:

```python
current = self.samples[:-SCOPE_SAMPLES]
following = self.samples[1:-SCOPE_SAMPLES + 1]
goes_up_through_zero = (current < 0) & (following >= 0)
start = np.argmax(goes_up_through_zero) + 1 if goes_up_through_zero.any() else 0
```

`current` a `following` jsou stejné vzorky posunuté o jeden, takže se porovnávají sousedi. `np.argmax` na poli `True` / `False` vrátí první `True`. Konec nahrávky se vynechává, aby se za začátek ještě vešlo 512 vzorků.

- `peak_level_db` je největší vzorek nahrávky (bez znaménka) v dB.
- `peak_frequency` najde nejsilnější koš (první dva přeskočí). Skutečný vrchol obvykle leží mezi dvěma koši, proto se nejsilnějším košem a jeho sousedy proloží **parabola** a vezme se její vrchol. Když je všechno pod -60 dB, vrátí `None`.
- `band(low_hz, high_hz)` vezme nejsilnější koš v rozsahu a `db_to_strength` ho převede na 0..1: -60 dB je 0, -30 dB je 0,5, 0 dB je 1.

## 2. Čísla pro obraz (`sirens/visual/features.py`)

`SoundFeatures.update` jednou za snímek spočítá čísla, která pak čtou všechny vrstvy:

| Atribut | Co to je |
|---|---|
| `time` | sekundy běhu obrazu, pohání vlnění |
| `level` | hlasitost 0..1 |
| `bass`, `mid`, `high` | síla pásem 20–250, 250–2000 a 2000–20000 Hz |
| `beat` | 1 při úderu, pak dohasíná |
| `spectrum` | 96 bodů spektra od 40 Hz do 12 kHz |

Těch 96 bodů je rozmístěných logaritmicky (`np.geomspace`), tedy vždy o stejný násobek. Jinak by skoro všechny připadly na výšky a basy by dostaly jen pár bodů. `np.searchsorted` ke každé frekvenci najde první koš, který je na ní nebo nad ní.

**Detekce úderu** (`detect_beat`):

```python
jumped = kick - self.last_kick > BEAT_JUMP
waited_enough = self.time - self.last_beat_time > MIN_BEAT_GAP
if jumped and waited_enough:
    self.beat = 1
    self.last_beat_time = self.time
else:
    self.beat *= BEAT_FADE
self.last_kick = kick
```

`kick` je síla pásma 100–300 Hz, kde je slyšet začátek kopáku. V celých basech by ho zakryla basová linka. Úder je, když tahle síla proti minulému snímku vyskočí o víc než 0,08 a od minulého úderu uběhlo aspoň 0,18 s, aby se jeden kopák nepočítal dvakrát. Jinak se `beat` každý snímek násobí 0,85 a plynule dohasne.

## 3. Obraz v paměti

Obrázek je numpy pole tvaru `(360, 640, 3)`: 360 řádků, 640 sloupců, v každém bodě červená, zelená a modrá. Nejdřív se píše řádek (y), pak sloupec (x), a řádek 0 je nahoře. Používají se dva druhy čísel:

- `float32` od 0 do 1: v tom se počítá, protože jde násobit a sčítat, aniž by čísla přetekla,
- `uint8` od 0 do 255: v tom kreslí OpenCV hladké čáry a to chce wx k zobrazení.

Hodí se vědět: `picture[:, :320]` je levá polovina a `[::-1]` otočí pořadí.

## 4. Vrstvy (`sirens/visual/layers.py`)

### Třída `Layer`

Každá vrstva dědí z `Layer` a ta z `Adjustable`, takže má seznam sliderů `PARAMS` a metody `get` / `set`. Důležitá je metoda `apply(picture, sound)`, která vrací nový obraz. `IS_SOURCE` říká, jestli jde o tvar (kreslí něco nového), nebo o efekt (mění, co už je nakreslené).

Většina vrstev má slidery **React to** (na co reagovat: nic, Level, Bass, Mid, High, Beat) a **Reaction** (jak silně). `Layer.reaction` vybere příslušné číslo zvuku a vynásobí ho silou. `Layer.color` převede odstín (0 až 360 stupňů) a jas na tři čísla R, G, B pomocí `colorsys.hsv_to_rgb`.

Tvary se nekreslí rovnou do obrazu. `black_drawing` udělá černý obrázek `uint8`, OpenCV do něj nakreslí tvar a `add_light` ho k obrazu **přičte**. Černá tak nic nezmění a překryvy se rozsvítí, jako když svítí dva projektory na stejné místo.

### Ring: kruh tvarovaný spektrem

```python
outline = np.concatenate([sound.spectrum, sound.spectrum[::-1]])
size = self.get("Size") * (1 + 0.5 * self.reaction(sound))
radius = HEIGHT * (size + 0.25 * self.get("Spectrum") * outline)
angles = np.linspace(0, 2 * np.pi, len(outline), endpoint=False) - np.pi / 2
x = WIDTH / 2 + radius * np.cos(angles)
y = HEIGHT / 2 + radius * np.sin(angles)
```

Spektrum se přilepí samo za sebe pozpátku, aby obrys na sebe po celém kole navazoval. Zvuk kruh nafoukne a silné frekvence ho místně vyboulí. Body se spočítají z úhlu a poloměru (kosinus dá x, sinus y) a `cv2.polylines` je spojí do uzavřené čáry.

### Particles: částice ze středu

`Particle` je malá třída s polohou, rychlostí a jasem. V každém snímku:

1. vznikne pár nových ve středu (`how_many_new`, nejvýš 800 dohromady), s náhodným směrem a rychlostí,
2. každá se posune o svou rychlost a její jas se vynásobí **Life**,
3. skoro zhasnuté (jas pod 0,05) se vyhodí,
4. zbylé se nakreslí jako kroužky (`cv2.circle`).

S „React to: Beat“ tak při každém úderu vyletí sprška. Když vrstva na nic nereaguje, rodí částice stále stejně.

### Feedback: stopy za tvary

```python
zoom = self.get("Zoom") + 0.05 * self.reaction(sound)
spin_and_zoom = cv2.getRotationMatrix2D(CENTER, self.get("Spin"), zoom)
return cv2.warpAffine(picture, spin_and_zoom, (WIDTH, HEIGHT)) * self.get("Fade")
```

Painter si pamatuje minulý snímek. Když je mezi vrstvami Feedback, začne nový snímek z něj, ne z černé. Feedback ho zvětší a pootočí kolem středu (`warpAffine`) a ztmaví. Staré tvary tak odplouvají a slábnou.

### Mirror: zrcadlo

```python
left_half = picture[:, :WIDTH // 2]
picture[:, WIDTH // 2:] = left_half[:, ::-1]
```

Levá polovina se otočí a zapíše do pravé. Pro horní a dolní stejně, jen po řádcích. Čistě operace s polem, bez OpenCV.

### Glow: záře

`GlowLayer` nemá `apply`, ale `halo`: rozmaže obraz Gaussovým rozmazáním a vynásobí silou. Painter tu záři přičte až nakonec. Velké rozmazání je drahé, proto se od poloměru 4 obraz nejdřív 4x zmenší, rozmaže čtvrtinovým poloměrem a zase zvětší. Rozmazaný obraz nemá detaily, takže to není poznat.

### Warp: vlnění

```python
moved_columns = self.columns + amount * np.sin(wave_angle * self.rows / HEIGHT + time)
moved_rows = self.rows + amount * np.sin(wave_angle * self.columns / WIDTH + 1.3 * time)
```

`columns` a `rows` jsou dvě tabulky (`np.meshgrid`), které pro každý pixel říkají jeho sloupec a řádek. Přičtením sinusovky vznikne mapa „odkud si má tenhle pixel vzít barvu“. Vodorovný posun závisí na řádku, svislý na sloupci a čas vlny hýbe. `cv2.remap` pak pixely podle mapy přeskládá, za okrajem obraz zrcadlí.

## 5. Skládání snímku (`sirens/visual/painter.py`)

`Painter` dědí ze `Stack`, stejně jako rack se zvukovými bloky, takže přidávání, mazání a posouvání vrstev je společné.

```python
picture = self.last_picture if has_feedback else black_picture()
glow = black_picture()
for layer in layers:
    if isinstance(layer, GlowLayer):
        glow += layer.halo(picture, self.sound)
    else:
        picture = layer.apply(picture, self.sound)

self.last_picture = np.clip(picture, 0, 1)
return (np.clip(self.last_picture + glow, 0, 1) * 255).astype(np.uint8)
```

Na pořadí vrstev záleží, protože každá pracuje s tím, co jí dala ta nad ní (Glow rozmaže jen to, co je nad ním). Glow se schválně neukládá do `last_picture`: s Feedbackem by se záře sčítala v každém snímku znovu a obraz by zbělal. `np.clip` ořízne hodnoty do 0..1.

## Na co se tě můžou zeptat

**1. Jak počítáte spektrum? Používáte FFT z knihovny?**
Ne, je to vlastní DFT podle definice. Předem si spočítám matice kosinů a sinusů pro všechny koše a vzorky. Nový úsek vynásobím Hannovým oknem, pak oběma maticemi (reálná a imaginární část), přes Pythagora dostanu velikost, přepočítám ji na amplitudu a na decibely.

**2. K čemu je okno?**
Úsek je vystřižený natvrdo a skok na krajích by udělal ve spektru falešné frekvence. Okno úsek na krajích plynule ztlumí do nuly.

**3. Jaké je rozlišení spektra?**
44 100 / 2048 = 21,5 Hz na koš. Delší úsek by dal jemnější rozlišení, ale pomalejší reakci.

**4. Jak funguje detekce úderu?**
Sleduju pásmo 100–300 Hz, kde je začátek kopáku. Když oproti minulému snímku vyskočí o víc než 0,08 a od minulého úderu uběhlo aspoň 0,18 s, je beat 1. Jinak se každý snímek násobí 0,85.

**5. Jak vypadá obraz v paměti a proč float?**
Pole 360 x 640 x 3. Počítám ve `float32` 0..1, protože jde sčítat bez přetečení, na konci ořežu a převedu na `uint8` 0..255.

**6. Jak se vrstvy skládají?**
Shora dolů, každá dostane obraz a vrátí upravený. Tvary se k obrazu přičítají jako světlo, efekty mění celý obraz, záře se přičte až na konec.

**7. Proč se Glow neukládá do paměti pro Feedback?**
Sčítala by se v každém snímku znovu a obraz by zbělal.

**8. Která vrstva je čistě vaše operace nad obrazem?**
Mirror: půlku pole obrátím (`[:, ::-1]`) a zapíšu do druhé. U Warp si mapu posunů počítám sám ze sinusovek a OpenCV `remap` ji jen použije.

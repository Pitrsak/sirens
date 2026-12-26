# 40 — Hlavní okno a ovládací prvky

Tahle kapitola je o tom, z čeho je postavené okno: jak funguje wxPython, na čem stojí všechny ručně kreslené prvky, jak vzniká pravý panel a co dělá hlavní okno. Samotné záložky jsou v kapitole [50](50-zalozky.md).

| Soubor | Co v něm je |
|---|---|
| `sirens/ui/main_frame.py` | `MainFrame`: hlavní okno, hlavička, časovač, ukládání |
| `sirens/ui/canvas.py` | `Canvas` (základ všech kreslených prvků) a `Pen` (kreslicí příkazy) |
| `sirens/ui/slider.py` | `Slider` |
| `sirens/ui/widgets.py` | `Caption`, `Button`, `TextButton`, `StatusPill`, `ChoiceRow`, `label`, `divider`, `confirm` |
| `sirens/ui/page.py` | `Page`: společná kostra záložek |
| `sirens/ui/sidebar.py` | `Sidebar`: pravý panel |
| `sirens/ui/stack_editor.py` | `StackEditor`: seznam bloků zvuku nebo vrstev obrazu v panelu |
| `sirens/ui/views.py` | `GraphView`, `ScopeView`, `SpectrumView`, `PictureView` |
| `sirens/ui/theme.py` | barvy a písmo |

## Jak funguje wxPython

**Hlavní smyčka.** Program s oknem neproběhne shora dolů a neskončí. `sirens/__main__.py` vytvoří `wx.App`, zvukový engine a okno a zavolá `app.MainLoop()`. Ta smyčka čeká na **události** (klik, klávesa, časovač, „překresli se“) a pro každou zavolá funkci, kterou jsme k ní navázali přes `Bind`. Všechen kód okna běží v této jedné smyčce, takže když nějaká funkce trvá dlouho, okno zamrzne.

**Okna uvnitř oken.** `wx.Frame` je okno s titulkem, `wx.Panel` je obdélník uvnitř. První argument prvku je jeho **rodič**: prvek leží uvnitř rodiče a zanikne s ním.

**Sizery.** Pozice se většinou nezadávají v pixelech, skládá je sizer: `wx.BoxSizer(wx.VERTICAL)` pod sebe, `wx.HORIZONTAL` vedle sebe. V `Add(prvek, 1, wx.EXPAND)` druhé číslo říká, jestli prvek dostane zbylé volné místo (`1`), nebo jen tolik, kolik potřebuje (`0`). `wx.EXPAND` ho roztáhne i v druhém směru. Schované prvky sizer přeskočí.

**`event.Skip()`** řekne wx, ať událost zpracuje i obvyklým způsobem. Bez něj by například po `EVT_CLOSE` okno zůstalo otevřené.

## Canvas a Pen: základ kreslených prvků

Slidery, tlačítka, grafy, klaviatura, mřížka s notami i časová osa jsou potomci jedné třídy, `Canvas`. Ta vyřeší jednou to, co by jinak bylo v každém prvku: překreslování a myš. Potomek přepíše jen to, co potřebuje:

| Metoda | Kdy se zavolá |
|---|---|
| `draw(pen, width, height)` | prvek se má nakreslit |
| `mouse_pressed(x, y)` | stisk tlačítka myši |
| `mouse_dragged(x, y)` | pohyb se stisknutým tlačítkem |
| `mouse_moved(x, y)` | pohyb bez stisku |
| `mouse_released(x, y)` | puštění |
| `double_clicked(x, y)` | dvojklik (když ho potomek nepřepíše, chová se jako stisk) |
| `wheel_turned(steps)` | kolečko nebo posun po touchpadu |

### Kreslení

```python
def on_paint(self, event):
    dc = wx.AutoBufferedPaintDC(self)
    dc.SetBackground(wx.Brush(self.background))
    dc.Clear()
    self.draw(Pen(dc), *self.GetClientSize())
```

Kreslí se v obsluze `EVT_PAINT`. **DC** (device context) je plátno. „Buffered“ znamená, že se obraz nejdřív celý nakreslí do paměti a pak ukáže, takže neblikne. Hvězdička před `GetClientSize()` rozbalí velikost na dva argumenty, šířku a výšku.

`redraw` nic nekreslí. Volá `Refresh`, tedy jen wx oznámí, že prvek je potřeba překreslit, a wx pak pošle `EVT_PAINT`. Po každé změně stavu proto stačí zavolat `self.redraw()`.

`Pen` je obal nad `wx.GraphicsContext`, který umí hladké hrany a průhlednost. Má příkazy `box`, `framed_box` (obdélník s okrajem), `line`, `curve`, `filled_shape`, `text`, `caption` (nadpis velkými písmeny s mezerami), `picture` (obrázek se zachovaným poměrem stran) a ořez `draw_only_inside` / `draw_everywhere`.

### Myš a capture

```python
def on_press(self, event):
    self.CaptureMouse()
    self.mouse_pressed(event.GetX(), event.GetY())
```

`CaptureMouse` znamená: dokud tlačítko nepustím, posílej události myši tomuto prvku, i když kurzor vyjede ven. Bez toho by se tažení slideru přes okraj zaseklo a puštění mimo klaviaturu by nepřišlo, takže by nota zůstala znít. `on_motion` podle `HasCapture()` pozná tažení od obyčejného pohybu a `on_release` capture uvolní. O capture může prvek i přijít (třeba když vyskočí dialog), pak se zavolá `mouse_released(-1, -1)`, tedy puštění mimo prvek.

### Kolečko

Touchpad posílá mnoho drobných pootočení. `on_wheel` je sčítá v `unfinished_turn` a `wheel_turned` zavolá, až se nasbírá aspoň jeden celý krok.

## Malé prvky (`sirens/ui/widgets.py`)

- `label` je obyčejný text (`wx.StaticText`), `divider` tenká čára (panel široký 1 px), `Caption` nakreslený nadpis velkými písmeny.
- `Button` je zaoblené tlačítko. Spustí se při **puštění** myši uvnitř, takže tažením pryč jde klik odvolat. S `bright=True` je bílé: tak vypadá **Play** a vybraná záložka.
- `TextButton` je malé tlačítko jen z textu, například **Remove** v nadpisu bloku.
- `StatusPill` je zaoblený štítek s jedním řádkem textu.
- `ChoiceRow` je popisek a řada voleb, z nichž je vybraná právě jedna. Ze souřadnice x spočítá, na kterou se kliklo.
- `confirm` je dialog, kde se tlačítka jmenují podle akce („Remove“, „Cancel“) a výchozí je Cancel.

### `wx.CallAfter`

`wx.CallAfter(funkce)` znamená: zavolej ji, až doběhne zpracování současné události. `Button` i `ChoiceRow` takhle volají svoje akce, protože akce může smazat celý panel i s tlačítkem, na které se právě kliklo. Prvek nejde zničit uprostřed obsluhy jeho vlastní události. Ze stejného důvodu `Slider.close_number_field` ruší textové políčko přes `wx.CallAfter`.

## Slider (`sirens/ui/slider.py`)

Vodorovný pruh s popiskem, vedle rámeček s číslem a jednotka. Co slider nastavuje, popisuje `Param` (`sirens/param.py`): název, rozsah, výchozí hodnotu, jednotku, krok, jestli je logaritmický, a nápovědu.

| Akce | Výsledek |
|---|---|
| klik nebo tažení v pruhu | hodnota podle polohy |
| dvojklik v pruhu | výchozí hodnota |
| kolečko | o jeden krok, u slideru bez kroku o 1 % pruhu |
| klik na číslo | textové políčko pro přesnou hodnotu |
| najetí myší | tooltip s nápovědou, pokud ji parametr má |

Nad pruhem se kurzor změní na vodorovnou šipku a nad číslem na textový kurzor (`mouse_moved`).

### Poloha a hodnota

Poloha je číslo 0 (levý konec) až 1 (pravý). `Param.value_at` z ní udělá hodnotu:

```python
if self.logarithmic:
    return self.low * (self.high / self.low) ** position
return self.low + position * (self.high - self.low)
```

Lineární slider po celé délce stejně přidává. **Logaritmický** stejně násobí: u filtru má 20 → 200 Hz na pruhu stejnou délku jako 2000 → 20 000 Hz. Tak vnímáme frekvence i časy. `Param.position_of` počítá totéž opačně, podle něj se kreslí výplň.

Každá změna projde jednou metodou:

```python
def set_value(self, value):
    self.value = self.param.closest_allowed(value)
    self.on_change(self.value)
    self.redraw()
```

`closest_allowed` zaokrouhlí na krok a ořízne do rozsahu. `on_change` je **callback**, funkce, kterou slider dostal zvenku. Slider neví, co nastavuje, jen ji zavolá s novou hodnotou.

### Psaní čísla

`open_number_field` položí do rámečku `wx.TextCtrl`. Enter nebo kliknutí jinam hodnotu potvrdí, Esc vrátí původní. Čárka se převede na tečku, nesmysl jen pípne (`wx.Bell`). Enter i ztráta fokusu můžou přijít obě, druhé volání už žádné políčko nenajde a skončí. Hodnota se mění jen tehdy, když se text liší od původního.

## Stránka a pravý panel

`Page` je kostra všech tří záložek: vlevo sloupec `main_column`, svislá čára a vpravo `Sidebar`. Metodou `add_fixed_sidebar` jde nad něj přidat druhý, **pevný** panel, který při posouvání zůstává na místě. Na Sound je v něm skupina **Output** (Master a Keys), na Visual tlačítko **Fullscreen**.

`Sidebar` je `wx.ScrolledWindow`, tedy panel, který jde posouvat. Skládá řádky pod sebe metodami `add_heading` (nadpis s textovými tlačítky), `add_control`, `add_choice`, `add_dropdown`, `add_text_field`, `add_button` a `add_note`. Při změně se nic neupravuje: `clear` všechno smaže, stránka panel postaví znovu a `finish` přepočítá rozložení a délku posouvání.

### Jak vznikají slidery z PARAMS

Každý zvukový blok, nástroj i vrstva obrazu má seznam `PARAMS` a metody `get` / `set`. Panelu stačí ten seznam projít:

```python
for param in owner.PARAMS:
    self.add_control(param, owner.get(param.label),
                     on_change=lambda value, name=param.label: owner.set(name, value))
```

`add_control` udělá pro parametr s `choices` řádek voleb (`ChoiceRow`), jinak `Slider`, a nastaví tooltip. Panel o zvuku ani obraze nic neví, takže nový blok s novými parametry nepotřebuje žádnou změnu okna.

**Proč `name=param.label`.** `lambda` je malá funkce bez jména. Proměnné z okolí si čte až ve chvíli, kdy se spustí. Po skončení cyklu by všechny lambdy viděly poslední `param`, takže by každý slider měnil poslední parametr. Výchozí hodnota argumentu se ale vyhodnotí hned při vytvoření, takže si každá lambda uloží svoje jméno.

## StackEditor (`sirens/ui/stack_editor.py`)

Stejná třída upravuje bloky zvuku na Sound i vrstvy obrazu na Visual, protože obojí je `Stack`. Pro každou položku udělá nadpis s tlačítky **Off / On**, **Up**, **Down**, **Remove** (u Sampleru navíc **Load**) a pod ním slidery. Po každé akci zavolá `on_change`, tedy `refresh` stránky, a panel se postaví znovu.

Lambdy tu `name=` nepotřebují: `item` je argument metody `add_item` a každé její volání má svůj vlastní.

Tlačítko dole (**Add block** nebo **Add layer**) zavolá `choose_new_item`, která ukáže vyskakovací nabídku `wx.Menu`: nejdřív zdroje (`IS_SOURCE`), čára, pak efekty.

## Grafy a obraz (`sirens/ui/views.py`)

- `GraphView` nakreslí rámeček, nadpis a údaj vpravo nahoře. Obsah kreslí potomek v `draw_content`.
- `ScopeView` (**SCOPE**) kreslí vzorky od -1 do 1 s mřížkou po milisekundách. Vpravo je špička v dB (nebo „silence“), délka výřezu a případně **CLIP**. Analyzátor nahrává před hlasitostí Master, takže CLIP se týká signálu před ní. `y_of` je „střed mínus hodnota“, protože na obrazovce roste y dolů.
- `SpectrumView` (**SPECTRUM**) má frekvenční osu logaritmickou od 20 Hz do 20 kHz a svislou od 0 do -90 dB, pod křivkou průhlednou plochu. Vpravo píše nejsilnější frekvenci.
- `PictureView` (**VISUAL**) ukazuje obraz v rámečku. `to_bitmap` udělá z pole `wx.Bitmap.FromBuffer`, `draw_content` ho roztáhne tak, aby se vešel.

## Hlavní okno (`sirens/ui/main_frame.py`)

### Start

`MainFrame.__init__` vytvoří píseň s jednou stopou, přehrávač a hraní na klávesnici, postaví okno (`build_window`), načte autosave, ukáže záložku Sound a spustí časovač: `self.timer.Start(1000 // FPS)`, tedy každých 33 ms.

`build_header` skládá hlavičku: nápis, tři záložky, **Open**, **Save** a **Play / Stop**. Záložka je obyčejný `Button` a i tady je v cyklu `lambda name=name: ...`. Všechny tři stránky se vytvoří hned a `show_page` jen přepíná, která je vidět, a vybrané tlačítko udělá bílé.

### Stopy a přehrávání

`select_track` řekne o vybrané stopě klávesnici (MIDI kanál) i stránkám Sound a Song. `tracks_changed` po přidání nebo smazání stopy pošle enginu nové výstupy. `toggle_playing` pustí nebo zastaví přehrávač, `show_play_or_stop` přepíše text tlačítka a překreslí Song.

### Ukládání

`capture` a `restore` převádí práci na slovník a zpět přes `sirens/session.py`. `autosave` zapisuje jen tehdy, když se od minula něco změnilo. `open_song` si před otevřením schová současný stav, a když je soubor vadný, vrátí ho.

### 30x za sekundu (`on_timer`)

1. Spočítá, kolik času uběhlo od minule.
2. `analyzer.update()`.
3. Aktualizuje jen to, co je vidět: stránku Sound, Song, nebo Visual (ta i kvůli Fullscreenu).
4. Každé 2 s udělá autosave a zahodí staré zvuky, které už doprolnuly (`forget_old_sounds`).

`on_close` zastaví časovač, uloží, zastaví přehrávač, vypne noty, zavře Fullscreen a zvukový server.

## Vzhled (`sirens/ui/theme.py`)

Barvy okna jsou tu pojmenované na jednom místě (tmavé pozadí, bílý akcent). `see_through` udělá z barvy průhlednou, `font` vrací písmo a mimo macOS velikost přepočítá, aby text nebyl o třetinu větší.

## Na co se tě můžou zeptat

**1. Jak funguje hlavní smyčka?**
`MainLoop` čeká na události a pro každou volá funkci navázanou přes `Bind`. Vše běží v jedné smyčce, proto nesmí nic trvat dlouho.

**2. Jak se kreslí slider?**
`Slider` dědí z `Canvas`. `Canvas` při `EVT_PAINT` vytvoří `Pen` a zavolá `draw`, slider nakreslí pruh, výplň, popisek, rámeček s číslem a jednotku. `redraw` jen požádá o překreslení.

**3. Proč vlastní slider a ne `wx.Slider`?**
Kvůli vzhledu a chování: popisek a číslo v jednom řádku, logaritmická stupnice, dvojklik na výchozí hodnotu, psaní čísla. Standardní `wx.Slider` s popiskem by byl jednodušší.

**4. Co znamená logaritmický slider?**
Stejný kus pruhu znamená stejný násobek: `low * (high / low) ** position`.

**5. Jak panel ví, jaké slidery ukázat?**
Z `PARAMS` objektu. `add_controls` pro každý udělá slider nebo volbu a napojí ho na `owner.set`.

**6. Proč `lambda value, name=param.label`?**
Aby si každá lambda zapamatovala svůj popisek, ne poslední z cyklu.

**7. Proč `wx.CallAfter`?**
Kliknutí na Remove smaže panel i s tím tlačítkem, takže akce musí počkat, až událost doběhne.

**8. K čemu je `CaptureMouse`?**
Prvek dostává pohyb a puštění myši i mimo sebe.

**9. Co se děje v `on_timer`?**
Analýza zvuku, překreslení viditelné stránky a každé 2 s autosave.

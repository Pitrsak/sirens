# Průvodce kódem Sirens — začni tady

Průvodce je pro člověka, který potřebuje kód Sirens pochopit tak, aby ho uměl vysvětlit u prezentace i u ústní zkoušky. Nepředpokládá hudební teorii a z Pythonu jen málo.

## Kapitoly

| Kapitola | O čem je |
|---|---|
| [00-zacni-tady.md](00-zacni-tady.md) | velký obrázek, mapa souborů, co se děje po spuštění |
| [01-zaklady.md](01-zaklady.md) | minimum Pythonu, pyo, wxPython, numpy a zvuku |
| [10-zvuk.md](10-zvuk.md) | jak vzniká zvuk: engine, nástroj, rack, bloky |
| [20-pisen-a-data.md](20-pisen-a-data.md) | píseň, patterny, přehrávač, ukládání |
| [30-obraz-a-svetlo.md](30-obraz-a-svetlo.md) | analýza zvuku (DFT), obraz z vrstev |
| [40-okno-a-ovladaci-prvky.md](40-okno-a-ovladaci-prvky.md) | hlavní okno, wxPython, vlastní ovládací prvky |
| [50-zalozky.md](50-zalozky.md) | záložky Sound / Song / Visual |
| [90-otazky.md](90-otazky.md) | otázky ke zkoušce s odpověďmi |
| [99-slovnicek.md](99-slovnicek.md) | slovníček pojmů |

Odkaz `sirens/audio/sources.py`, `PianoBlock.make_overtone` znamená soubor a jméno třídy a metody v něm. Měj při čtení aplikaci spuštěnou a každou věc si v ní zkus.

Spuštění na macOS ve složce projektu (první dva řádky jen poprvé):

    python3.13 -m venv .venv
    .venv/bin/python -m pip install -i https://service.iim.cz/devpi/root/mm1 -r requirements.txt
    .venv/bin/python main.py

## Co Sirens je

Sirens je desktopová aplikace v Pythonu. Na záložce **Sound** se ze zvukových bloků skládá nástroj. Na záložce **Song** se z nástrojů dělá píseň: až 8 stop, každá má patterny s notami a řádek na časové ose. Na záložce **Visual** se z vrstev skládá obraz, který reaguje na to, co právě hraje. Zvuk jedné stopy jde uložit jako preset, celá práce se ukládá sama (autosave) nebo do souboru.

Knihovny jsou **pyo** (zvuk), **wxPython** (okno a ovládání) a **opencv-python** (kreslení do obrazu, instaluje se s ním i **numpy**). Zbytek je standardní knihovna Pythonu.

## Mapa souborů

```
main.py                 spouštěč, zavolá sirens/__main__.py
sirens/
  __main__.py           vytvoří wx aplikaci, zvukový engine a hlavní okno
  notes.py              jména not a která klávesa piana je černá
  param.py              Param = popis jednoho slideru, Adjustable = věc se slidery
  stack.py              Stack = seznam prvků pod sebou (bloky zvuku, vrstvy obrazu)
  song.py               Song, Track, Pattern, Note: data písně
  session.py            převod práce na slovník a JSON a zpět
  audio/
    signals.py          smooth, multiply, keep_forever a Crossfader (výměna zvuku)
    block.py            Block: společný základ všech bloků zvuku
    sources.py          zdroje: Oscillator, Noise, Piano, Sampler
    effects.py          efekty: Filter, Distortion, Bitcrush, Delay, Reverb
    rack.py             Rack: bloky jednoho nástroje, propojuje je shora dolů
    instrument.py       nástroj jedné stopy: noty, obálka, hlasitost
    engine.py           pyo server a výstup do reproduktorů
    player.py           přehrávač: hodiny, které posílají noty podle písně
    analyzer.py         osciloskop a vlastní DFT (spektrum)
  visual/
    features.py         z analýzy spočítá hlasitost, basy, středy, výšky, úder
    layers.py           druhy vrstev obrazu
    painter.py          poskládá vrstvy do jednoho snímku
  ui/
    main_frame.py       hlavní okno, horní lišta, časovač
    page.py             Page: společné rozložení záložky (obsah vlevo, panel vpravo)
    sound_page.py       záložka Sound
    song_page.py        záložka Song
    visual_page.py      záložka Visual
    fullscreen.py       okno s obrazem přes celou obrazovku
    canvas.py           Canvas (základ všech vlastních prvků) a Pen (kreslicí příkazy)
    slider.py           slider
    widgets.py          tlačítka, záložky, řada voleb a další drobnosti
    sidebar.py          pravý panel
    stack_editor.py     bloky a vrstvy v pravém panelu
    keys.py             hraní z klávesnice počítače
    piano.py            nakreslená klaviatura
    views.py            osciloskop, spektrum, plocha s obrazem
    pattern_view.py     mřížka s notami
    timeline_view.py    časová osa
    theme.py            barvy a písmo
assets/                 uložené písně (songs) a presety zvuků (presets)
```

Rozdělení je podle toho, co kód dělá. `audio/` neví nic o oknech, `visual/` neví nic o pyo a dostává jen čísla z analýzy, `ui/` ukazuje data a volá metody ostatních. Na otázku „proč je to takhle rozdělené“ se odpovídá takto: každou část jde pochopit a změnit zvlášť.

## Co se stane po spuštění

`sirens/__main__.py`, `main`:

```python
    app = wx.App()
    engine = AudioEngine()
    window = MainFrame(engine)
    window.Show()
    app.MainLoop()
```

Engine vzniká dřív než okno, protože pyo objekty jdou vytvářet až po startu serveru a okno je při vytvoření hned potřebuje (nástroj první stopy). `MainLoop` pak čeká na kliknutí, klávesy a časovač, dokud se okno nezavře.

## Tři věci, které běží zároveň

| Kdo | Co dělá | Kde |
|---|---|---|
| zvukové vlákno pyo | po kouscích 512 vzorků počítá zvuk a posílá ho do reproduktorů | uvnitř knihovny pyo |
| hodiny přehrávače | 48x za takt posílají nástrojům noty, když hraje píseň | `sirens/audio/player.py` |
| hlavní vlákno wx | reaguje na myš a klávesy, 30x za sekundu překresluje a počítá obraz | `sirens/ui/main_frame.py` |

Vlákno je kus programu, který běží souběžně s ostatními. Python nepočítá jednotlivé vzorky zvuku, jen propojí pyo objekty („tenhle oscilátor jde do tohohle filtru“) a mění jejich parametry. Proto zvuk neseká, i když okno zrovna kreslí.

## Cesta noty: od klávesy k reproduktoru

```
klávesa A
  -> ui/keys.py             nota 60 (střední C) v základní oktávě
  -> engine.note_on         MIDI zpráva na kanál vybrané stopy
  -> Instrument (Notein)    nota dostane jeden ze 4 hlasů, vznikne frekvence a obálka
  -> Rack                   zdroje vyrobí signál, efekty ho upraví
  -> instrument.output      hlasy sečtené, krát Volume nástroje
  -> AudioEngine            součet stop, krát Master, ořez -1..1, oba reproduktory
```

Přehrávač písně jde stejnou cestou, jen `engine.note_on` volá `player.py` podle patternů. MIDI klávesnice posílá zprávy rovnou do pyo.

## Cesta zvuku do obrazu

```
součet stop (před sliderem Master)
  -> audio/analyzer.py      nahraje 2048 vzorků, spočítá spektrum vlastní DFT
  -> visual/features.py     hlasitost, basy, středy, výšky, úder
  -> visual/painter.py      vrstvy shora dolů kreslí a upravují obraz
  -> ui/visual_page.py      ukáže obrázek v okně nebo na celé obrazovce
```

## Kde je vlastní zpracování signálu

- Spektrum zvuku vlastní DFT: `sirens/audio/analyzer.py`, `Analyzer.dft` (kapitola 30).
- Vlastnosti zvuku pro obraz a detekce úderu: `sirens/visual/features.py` (kapitola 30).
- Obraz jako pole pixelů: `sirens/visual/layers.py` (kapitola 30).
- Zkreslení, bitcrush, piano, výpočty frekvencí: `sirens/audio/effects.py` a `sources.py` (kapitola 10).

## V jakém pořadí číst

1. Kapitolu 01, stačí zběžně.
2. Kód `notes.py`, `param.py`, `stack.py`. Jsou krátké a používá je všechno ostatní.
3. Kapitolu 10 a k ní `audio/`: `signals.py`, `block.py`, `sources.py`, `effects.py`, `rack.py`, `instrument.py`, `engine.py`.
4. Kapitolu 30 a k ní `analyzer.py` a `visual/`. Na tuhle část se nejspíš budou ptát nejvíc.
5. Kapitolu 20 a k ní `song.py`, `player.py`, `session.py`.
6. Kapitoly 40 a 50 a k nim `ui/`, stačí v principu.
7. Kapitolu 90 jako test.

Kód se nejlíp pochopí tak, že v něm něco schválně změníš a sleduješ, co se stane (třeba `VOICES = 4` v `instrument.py` na 1). Potom to vrať zpátky.

## Co se může ptát u zkoušky

**Jak je aplikace rozdělená?** Na `audio/` (zvuk), `visual/` (obraz) a `ui/` (okno). Data písně a ukládání leží přímo v `sirens/`.

**Proč se engine vytváří před oknem?** Pyo objekty jdou tvořit až po startu serveru a okno je hned vytváří.

**Co běží současně?** Zvukové vlákno pyo, vlákno hodin přehrávače a hlavní vlákno wx.

**Co je vaše vlastní práce se signálem?** DFT, detekce úderu, vrstvy obrazu, waveshaping (Distortion, Bitcrush), piano ze sinusovek a výpočty frekvencí a cutoffu.

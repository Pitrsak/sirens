# 90 — Otázky na zkoušku

Otázky k jednotlivým částem jsou na konci kapitol [10](10-zvuk.md), [20](20-pisen-a-data.md), [30](30-obraz-a-svetlo.md), [40](40-okno-a-ovladaci-prvky.md) a [50](50-zalozky.md). Tady jsou otázky přes celou aplikaci. Nejdřív zkus odpovědět sám.

**1. Popiš architekturu. Proč je takhle rozdělená?**
`audio/` dělá zvuk (engine, nástroj, bloky, přehrávač, analýza), `visual/` obraz z vrstev, `song.py` a `session.py` drží data a ukládání, `ui/` je okno. Zvuk ani obraz o oknech nic neví, takže každá část jde pochopit a změnit zvlášť.

**2. Co se stane, když stisknu klávesu A?**
`keys.py` ji přeloží na notu 60, `engine.note_on` pošle MIDI zprávu na kanál vybrané stopy, `Notein` v nástroji jí přidělí hlas, bloky v racku vyrobí zvuk, engine sečte stopy, vynásobí hlasitostí, ořízne a pošle do repro.

**3. Kolik vláken aplikace má?**
Tři hlavní: zvukové vlákno pyo (počítá vzorky), hodiny přehrávače (posílají noty, kvůli rytmu mají vlastní vlákno) a hlavní vlákno wx (události a časovač 30x za sekundu).

**4. Kde máte vlastní zpracování zvuku?**
DFT v `analyzer.py`, křivky zkreslení a bitcrush počítané do tabulek (`sirens/audio/effects.py`), piano poskládané z osmi sinusovek a křivka poklesu (`sirens/audio/sources.py`), pásma a detekce úderu.

**5. Kde máte vlastní zpracování obrazu?**
Obraz je numpy pole, které vrstvy upravují: sčítání vrstev, zpětná vazba, záře, vlnění posunem pixelů, zrcadlení, částice. OpenCV kreslí tvary a dělá rozmazání, otočení a přeskládání pixelů.

**6. Jak spolu souvisí zvuk a obraz?**
Analyzátor vezme 2048 vzorků výstupu a spočítá spektrum, `SoundFeatures` z něj udělá čísla 0..1 a úder, vrstvy podle nich mění velikost, množství částic nebo posun. Na co vrstva reaguje, určuje **React to**.

**7. Jak funguje DFT a proč okno?**
Pro každou frekvenci sečte součin vzorků s kosinem a sinusem. Velký výsledek znamená, že frekvence ve zvuku je. Hannovo okno ztlumí kraje úseku, jinak by vznikly falešné frekvence.

**8. Na co si dáváte pozor, aby pyo nespadlo?**
Tabulky se za běhu neuvolňují (`keep_forever`), vyměněný zvuk se po dobu prolnutí drží v seznamu (`Crossfader.old_sounds`) a násobí se funkcí `multiply` přes `mul=` místo `*`. Kapitola 10.

**9. Jak funguje přehrávač?**
Vlastní vlákno tiká 48x za takt. V každém tiku vypne noty, kterým skončila délka, a zapne ty, které začínají. Čas dalšího tiku se přičítá k plánovanému, ne k „teď“, takže tempo neujíždí.

**10. Jak funguje ukládání?**
`session.py` převede práci na slovník a zapíše ho jako JSON, nejdřív do dočasného souboru, který pak nahradí původní. Autosave každé 2 s do `~/.sirens/autosave.json`, při startu se načte.

**11. Proč máte vlastní kreslené slidery místo `wx.Slider`?**
Kvůli vzhledu a chování: popisek a číslo v jednom řádku, logaritmická stupnice, dvojklik na výchozí hodnotu, psaní přesného čísla. Všechny kreslené prvky stojí na třídě `Canvas`. Jednodušší by byl standardní `wx.Slider` s popiskem.

**12. Co byste zlepšili?**
Pár známých věcí: chybí efekty na celý mix a rychlost animací a dohasínání je „za snímek“, takže závisí na FPS.

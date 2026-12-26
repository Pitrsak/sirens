# 99 — Slovníček

V závorce je kapitola s podrobnostmi.

**ADSR (obálka)** — průběh hlasitosti noty: náběh, pokles, držená úroveň, doznění. (10)

**Alikvoty** — tišší sinusovky na násobcích frekvence noty (u struny skoro násobcích), dávají tónu barvu. (10)

**Amplituda** — velikost kmitu, určuje hlasitost. (01)

**Aranžmá (arrangement)** — který pattern hraje stopa v kterém taktu. (20)

**Atribut** — proměnná patřící objektu (`self.name`) nebo třídě (`NAME`). (01)

**Beat (úder)** — chvíle, kdy pásmo 100–300 Hz prudce vyskočí. (30)

**Blok** — díl zvuku nástroje: zdroj (vyrábí) nebo efekt (upravuje). (10)

**BPM** — tempo, počet dob za minutu. (20)

**Buffer** — kousek vzorků zpracovaný naráz, v Sirens 512. (01)

**Callback** — funkce předaná jinému kódu, aby ji zavolal, až se něco stane. (40)

**Canvas** — naše třída, ze které dědí všechny ručně kreslené prvky. (40)

**Capture (myši)** — prvek dostává události myši i mimo sebe, dokud je nepustí. (40)

**Crossfader** — naše třída, která vymění znějící zvuk s krátkým prolnutím. (10)

**DC** — plátno ve wx, na které se kreslí při překreslení. (40)

**dB (decibel)** — logaritmická míra hlasitosti, -6 dB je asi poloviční amplituda. (30)

**Dědičnost** — třída přebírá metody jiné třídy (`class Painter(Stack)`). (01)

**DFT / FFT** — rozklad úseku zvuku na frekvence. FFT je rychlý algoritmus pro totéž, my počítáme DFT podle definice. (30)

**Doba / takt / krok / tik** — doba je úder tempa, takt 4 doby, krok políčko mřížky (16 na takt), tik třetina kroku. (20)

**Docstring** — popis funkce nebo třídy v trojitých uvozovkách. (01)

**Event (událost)** — klik, klávesa, časovač; wx na ni zavolá navázanou funkci. (40)

**Feedback** — vrstva obrazu, která pracuje s minulým snímkem. (30)

**Fokus** — prvek, kterému právě chodí stisky kláves. (50)

**Frekvence (Hz)** — počet kmitů za sekundu, výška tónu. (01)

**Hann (okno)** — křivka, která před DFT ztlumí kraje úseku. (30)

**Harmonické** — alikvoty na přesných násobcích základní frekvence: 2f, 3f... (10)

**Hlas (voice)** — jedna současně znějící nota nástroje, nástroj má 4. (10)

**JSON** — textový formát, do kterého se ukládá práce. (20)

**Koš (bin)** — jedna frekvence ve spektru, po 21,5 Hz. (30)

**Lambda** — malá funkce bez jména. (01, 40)

**Layer (vrstva)** — díl obrazu: tvar nebo efekt. (30)

**LFO** — velmi pomalá vlna, kterou není slyšet, jen s něčím hýbe (třeba s filtrem). V pyo se tak jmenuje i oscilátor, který umí slyšitelné tóny. (10)

**Logaritmická stupnice** — stejný kus pruhu znamená stejný násobek. (40)

**MIDI** — standard pro noty: kanál, číslo noty (60 = C4), síla 0..127. (01)

**`mul=`** — parametr pyo objektu, kterým se násobí jeho výstup. (10)

**numpy pole** — pole čísel, se kterým se počítá naráz. (01)

**Objekt / třída** — třída je šablona, objekt konkrétní věc podle ní. (01)

**Oktáva** — o 12 MIDI čísel výš, dvojnásobná frekvence. (50)

**Pattern** — úsek not jedné stopy (1, 2 nebo 4 takty), A až H. (20)

**Pen** — naše třída s kreslicími příkazy pro `Canvas`. (40)

**Piano roll** — mřížka na Song, kde se kreslí noty. (50)

**Preset** — uložený zvuk jedné stopy bez not. (50)

**Pyo objekt** — signál nebo tabulka, se kterou pracuje pyo server. (01)

**Rack** — bloky jednoho nástroje, zvuk teče shora dolů. (10)

**Refresh** — žádost, aby se prvek překreslil. (40)

**Sample rate** — vzorků za sekundu, 44 100. (01)

**Server (pyo)** — motor pyo, počítá zvuk ve vlastním vlákně. (10)

**Sizer** — rozvržení prvků ve wx. (40)

**Spektrum** — jak silně je ve zvuku která frekvence. (30)

**Stack** — seznam prvků pod sebou, dědí z něj Rack i Painter. (20)

**Stopa (track)** — jeden nástroj s patterny a řádkem na časové ose. (20)

**Tooltip** — nápověda, která se ukáže po najetí myší. (40)

**uint8 / float32** — celá čísla 0..255 / desetinná čísla. (30)

**Velocity** — síla zahrání noty, 1 až 127. (20)

**Vlákno (thread)** — část programu běžící souběžně s ostatními. (01)

**Vzorek (sample)** — jedno číslo zvuku v jednom okamžiku, -1 až 1. (01)

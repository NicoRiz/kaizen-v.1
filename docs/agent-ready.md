# Scritture agente e rilascio

## Contratto dati

L’agente usa il client Supabase pubblico e un JWT utente ottenuto con il login ordinario. Verifica l’identità con auth.getUser(). Usa quell’UUID come user_id. La chiave pubblica da sola non autentica l’utente. Account e dispositivi conservano la versione letta insieme all’operazione. Il trasporto di riferimento è src/lib/recordTransport.js.

- Per creare un ID stabile, INSERT con versione positiva. Un conflitto di unicità richiede una rilettura.
- Per cambiare un record, UPDATE filtrato su user_id, collection, id e versione letta. La versione scritta deve superare quella attesa. Controllare la risposta con SELECT id. Zero righe significa rileggere e riconciliare.
- Per completare un’azione aggiornare il payload con lo stesso controllo. Per eliminare impostare deleted_at e conservare ID, dati e versione. Tutti i lettori includono i tombstone.
- Dopo un timeout o una risposta persa, rileggere prima del replay. Confrontare payload JSON e stato di cancellazione. In caso di divergenza mantenere la copia significativa a ID deterministico e il tombstone sull’ID originale. Conservare la coda finché il database conferma.
- Leggere tutte le pagine in ordine collection, id. Un errore, un conteggio cambiato o chiavi duplicate invalidano il pull. Il risultato di più richieste non costituisce una fotografia transazionale del database.

## Controlli privacy

Le policy versionate di kaizen_records e kaizen_sync_state limitano SELECT/INSERT/UPDATE/DELETE all’utente autenticato con auth.uid() = user_id. Il bucket archive-attachments è privato. Le policy SELECT/INSERT/DELETE controllano bucket e primo segmento del percorso. Il journal e le analisi sono record privati. Il service worker esclude API e risposte cross-origin. L’archivio locale e i file esportati sono in chiaro per chi ha accesso al profilo browser o al file.

## Backup prima del rilascio e prova di ripristino

1. Bloccare modifiche durante l’acquisizione. Per ciascun account e dispositivo verificato esportare il JSON dall’app e annotare conteggi, coda, ultima sincronizzazione e data. Conservare il file cifrato con accesso limitato. Annotare SHA-256 fuori dal browser. Prima dell’aggiornamento esportare separatamente i dati locali legacy dal profilo d’origine.
2. Il JSON contiene dati del journal, cache, tombstone, operazioni e riferimenti agli allegati. I file binari richiedono una copia privata separata via download autenticato. Verificare conteggio, percorsi proprietario e hash. Un JSON da solo non ripristina i binari.
3. In laboratorio, con una copia sintetica e profilo nuovo, verificare l’hash e importare il JSON nell’account corretto. Confrontare ID, contenuti, completamenti, tombstone e coda. Riaprire offline, riconnettere, controllare che il replay non duplichi record. Verificare separatamente i binari.
4. In caso di errore sospendere il rilascio, conservare profilo, coda, export e allegati. Riaprire il backup in una copia isolata. Riconciliare le modifiche successive prima di qualsiasi sostituzione. Per ripristini reali richiedere autorizzazione distinta. I dati legacy senza proprietario restano nelle chiavi originali del profilo, escluse dalla sincronizzazione degli account.

## Proposta di rollout da approvare

I client aggiornati e gli agenti che seguono il contratto cooperano tramite CAS. Le policy di ownership consentono ancora a un vecchio client autenticato di usare l’upsert. Prima di abilitare agenti, distribuire e verificare l’aggiornamento su ogni PWA, inclusi i dispositivi che tornano online con una coda precedente. La sola invalidazione della cache non protegge da client arbitrari. Per un vincolo universale valutare separatamente la revoca delle scritture dirette e una funzione transazionale con identità del chiamante, versione attesa e regole RLS, dopo test e approvazione DDL. Nessuna migrazione inclusa in questa proposta.

## Ripetere TEST 003

Usare due servizi sul loopback. Il gateway su 127.0.0.1:55435 deve instradare /auth/v1 verso GoTrue e /rest/v1 verso PostgREST con PostgreSQL, schema record e policy del repository, registrazione sintetica abilitata e chiave pubblica di laboratorio. Servire la build PWA sul loopback 4177 configurandola per questo gateway. Eseguire node scripts/agent-lab.mjs e CHROME_PATH=/percorso/chromium node scripts/browser-agent-lab.mjs. I runner creano account temporanei e non accettano un endpoint remoto. Il test visuale e quello offline già presenti usano invece la build locale senza backend sulla 4176. Il laboratorio parziale verifica auth, RLS e dati, mentre Storage e Realtime richiedono prove distinte.

## Anteprima

vercel.json identifica le build ospitate anche se le variabili di sistema sono assenti. La build preview esclude le variabili Vite e imposta connect-src self. L’API journal risponde 503 senza elaborare il payload sulle preview. Prima di pubblicare verificare che il progetto usi il buildCommand del repository e che nessun override instradi richieste verso servizi di produzione.

## Evidenza di laboratorio

- Baseline di 85 test, poi 91 test Node superati. Build Vite completata con avviso sulla dimensione del bundle.
- Due login ordinari per lo stesso proprietario hanno conteso la stessa versione su PostgreSQL tramite GoTrue e PostgREST. Una mutazione ha vinto. Il contenuto concorrente è stato preservato. Verificati completamento, tombstone, replay e visibilità del secondo account.
- Chromium desktop e viewport mobile hanno creato dati nello stesso account. Una risposta è andata persa dopo il commit reale: la coda si è svuotata al replay con un solo record. Verificati chiusura e riapertura offline, riconnessione, conflitto con l’agente, export/import di una fixture e cambio account con pull in volo. Il browser ha acquisito 525 record di archivio in tre pagine, inclusi 175 tombstone.
- Le suite visual e offline sono passate in Chromium headless con profilo temporaneo. La suite offline attende ora il rendering dell’azione del progetto. Mobile verificato tramite emulazione del viewport.
- Per restare sul loopback con lo spazio disponibile, il laboratorio ha usato i binari reali di Auth e PostgREST, PostgreSQL temporaneo e un proxy locale. Restano da provare il canale Realtime e i binari Storage su stack completo, il dispositivo fisico e il deployment Vercel effettivo.
- localStorage conserva cache e coda dell’account in una singola scrittura. Le schede dello stesso profilo ricevono gli aggiornamenti storage e rifiutano uno stato già superato. localStorage non fornisce una transazione compare-and-set tra processi. La prova delle due sessioni ha usato contesti browser indipendenti.

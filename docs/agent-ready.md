# Scritture agente e rilascio

## Contratto dati

L’agente usa il client Supabase pubblico e un JWT utente ottenuto con il login ordinario. Verifica l’identità con auth.getUser(). Usa quell’UUID come user_id. La chiave pubblica da sola non autentica l’utente. Account e dispositivi conservano la versione letta insieme all’operazione. Il trasporto di riferimento è src/lib/recordTransport.js.

- Per creare un ID stabile, INSERT con versione positiva. Un conflitto di unicità richiede una rilettura.
- Per cambiare un record, UPDATE filtrato su user_id, collection, id e versione letta. La versione scritta deve superare quella attesa. Inviare anche expected_version con recordTransport.js e controllare la risposta con SELECT id. Prima della barriera proposta il trasporto ripiega sul CAS esistente se PostgREST indica che manca quella colonna. Zero righe significa rileggere e riconciliare.
- Per completare un’azione aggiornare il payload con lo stesso controllo. Per eliminare impostare deleted_at e conservare ID, dati e versione. Tutti i lettori includono i tombstone.
- Dopo un timeout o una risposta persa, rileggere prima del replay. Confrontare payload JSON e stato di cancellazione. In caso di divergenza mantenere la copia significativa a ID deterministico e il tombstone sull’ID originale. Conservare la coda finché il database conferma.
- Leggere tutte le pagine in ordine collection, id. Un errore, un conteggio cambiato o chiavi duplicate invalidano il pull. Il risultato di più richieste non costituisce una fotografia transazionale del database.

## Controlli privacy

Le policy versionate di kaizen_records e kaizen_sync_state limitano SELECT/INSERT/UPDATE/DELETE all’utente autenticato con auth.uid() = user_id. Il bucket archive-attachments è privato. Le policy SELECT/INSERT/DELETE controllano bucket e primo segmento del percorso. Il journal e le analisi sono record privati. Il service worker esclude API e risposte cross-origin. L’archivio locale e i file esportati sono in chiaro per chi ha accesso al profilo browser o al file.

## Terminale di Doc

Servono Node 22.16+, Docker e Supabase CLI 2.79.0 o successiva. Il laboratorio si avvia sulla macchina che esegue il runner. Usa porte locali libere 55435–55437 e un daemon isolato senza ingressi pubblici. La directory del laboratorio è nuova e contiene le migrazioni correnti del repository. [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started)

```sh
npm ci
lab=$(scripts/start-doc-lab.sh)
export KAIZEN_LAB_URL=http://127.0.0.1:55435
export KAIZEN_LAB_PUBLIC_KEY="$(cd "$lab" && supabase status -o json |
  node -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); process.stdout.write(s.PUBLISHABLE_KEY || s.ANON_KEY)')"
node scripts/doc-lab.mjs --services
```

Su un laboratorio isolato esistente impostare URL e chiave pubblica e lanciare direttamente l'ultimo comando. Il runner crea due identità sintetiche con registrazione ordinaria senza conferma e verifica il proprietario con un nuovo login e `auth.getUser()`. I JWT restano in memoria. Legge e rilegge ogni mutazione sui soli record di prova, compresi i tombstone. Il secondo account controlla l'isolamento RLS. Per calendarItems si modifica l'evento senza operazioni di completamento. `--services` aggiunge un evento Realtime via WebSocket e copia, rimozione e ripristino di un allegato sintetico. Il runner conserva i tombstone nel laboratorio fino alla sua rimozione. Con un laboratorio parziale si può omettere il flag o usare separatamente `--realtime` e `--storage`. L'accesso a un account ospitato richiede una verifica distinta.

Il modello corrente lega record, stato sync e percorso allegati al solo `auth.uid()`. Un'identità dedicata a Doc ha un proprio insieme di record. Una delega revocabile a un sottoinsieme dei dati di Nicolò richiede un cambiamento approvato al modello di autorizzazione. Il proprietario dovrebbe autorizzare separatamente l'identità Doc, le operazioni e le due collezioni, con revoca e verifica RLS. Eventuali allegati, Journal e altre collezioni richiederebbero scope distinti. Per un account con uno spazio proprio basta autorizzare e attivare quell'utente tramite il normale flusso Auth. I dati del workspace di Nicolò richiedono la politica di delega prima dell'accesso. [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Barriera database proposta

Gli script in `docs/proposals/` sono esterni alle migrazioni Supabase. Eseguire questi comandi nel laboratorio dopo aver verificato il percorso del repository e del lab.

```sh
repo=$PWD
(cd "$lab" && supabase db query --local --file "$repo/docs/proposals/kaizen-record-write-guard.sql")
node scripts/doc-lab.mjs --guard --services
(cd "$lab" && supabase db query --local --file "$repo/docs/proposals/kaizen-record-write-guard-rollback.sql")
node scripts/doc-lab.mjs
(cd "$lab" && supabase stop --no-backup)
unset KAIZEN_LAB_PUBLIC_KEY KAIZEN_LAB_URL
```

L'UPDATE conserva il filtro CAS e il trigger verifica che la versione dichiarata coincida con la riga bloccata, che la nuova versione sia maggiore e che l'identità resti immutata. Il valore dichiarato viene azzerato prima della scrittura. Un conflitto risponde 409, compreso un UPDATE alla stessa versione. In caso di risposta persa rileggere payload e tombstone per confermare il commit. Un client precedente può inserire un ID nuovo con versione positiva, ma un vecchio upsert su un ID già presente riceve 409. Un update a più righe fallisce per intero al primo conflitto. RLS e policy DELETE restano quelle esistenti. Il protocollo usa soft delete e mantiene i tombstone. Il DDL e il rollback sono transazionali e richiedono un lock sulla tabella. Dopo il rollback i dati mantengono la loro versione e il trasporto torna al CAS applicativo. Verificare esito e ricarica schema prima di proseguire.

## Backup e prova di ripristino

1. Sospendere modifiche. Su **ogni** profilo e dispositivo aprire Account e backup. Registrare account, ID dispositivo, versione, conteggi, ultimo sync e coda. Esportare il JSON prima di aggiornare, anche con coda non vuota. Conservare export separati per dispositivo e per account. Verificare di poter aprire il file e leggere record e queue. Conservare il file cifrato e calcolare SHA-256 al di fuori del browser.
2. Per una PWA precedente conservare anche export e snapshot legacy. Dopo l'aggiornamento, se sono presenti dati non attribuiti, usare **Esporta backup legacy del dispositivo** per leggere le vecchie chiavi, cache, coda e snapshot senza rimuoverli. Questi dati sono privi di attribuzione. Verificare l'origine di ciascun record e l'account di destinazione prima di confermare manualmente un import legacy. Se il profilo è stato condiviso e l'origine è incerta, conservare il file e fermare l'import. Estrarre separatamente i dati di eventuali snapshot storici necessari.
3. Per ogni allegato conservare i byte scaricati da una sessione del proprietario e un manifest con UUID proprietario, percorso completo nel bucket privato, MIME, lunghezza e SHA-256. Contare file e riferimenti anche nel backup degli elementi eliminati. Scaricare prima di rimuovere un allegato o sostituire dati locali. La verifica di hash del JSON copre solo riferimenti e contenuti testuali.
4. Ripristinare prima in un laboratorio isolato con un nuovo profilo. Verificare SHA-256 del JSON e dei binari. Accedere con l'identità di prova corrispondente, importare e confrontare ID, completamenti, tombstone e intenzioni della coda. Ripristinare i binari con l'utente autenticato e i percorsi UUID coerenti con i riferimenti. Se l'UUID di prova è diverso, rimappare assieme percorsi e riferimenti nella fixture. Rileggere byte e hash e controllare l'isolamento con il secondo account. Riaprire offline, riconnettere e verificare replay singolo e coda vuota dopo conferma.
5. Prima di svuotare dati del sito, disinstallare una PWA, rimuovere il profilo o usare **Sostituisci locale con account**, verificare export, manifest, allegati e conferma server per le operazioni attribuite. Conservare le code non confermate e l'intero profilo fino alla riconciliazione. Ogni ripristino reale richiede la propria autorizzazione.

## Ordine di rilascio e rollback

1. Verificare la PR nell'anteprima protetta offline. Verificare Auth, Storage, Realtime e sync in un laboratorio separato. Acquisire e verificare i backup.
2. Chiudere **tutte** le vecchie schede e finestre PWA dopo aver esportato. Su PC riaprire lo stesso URL e profilo in rete, ricaricare e verificare che il service worker della build nuova sia attivo e che la coda sia confermata. Su Android Chrome chiudere sia la PWA sia le schede dell'origine, riaprire dallo stesso profilo e ricaricare con rete. Se si usa iOS, riaprire la web app dallo stesso profilo e verificare analogamente con il browser e l'installazione in uso. Conservare i dati del sito. Ripetere avvio offline, una scrittura sintetica e riconnessione nel laboratorio. La scheda che attende il controllo può proseguire appena si chiude quella attiva.
3. Gli agenti e tutti i writer devono usare il nuovo trasporto. Sospendere i writer prima di applicare la barriera in un'eventuale finestra DDL autorizzata. Provare compatibilità e rollback in laboratorio. Convalidare scrittura, conflitto, rilettura e code prima di autorizzare eventuali accessi aggiuntivi. Vecchie schede non aggiornate non partecipano al lock Web Locks.
4. In caso di errore sospendere scritture e preservare export, profili, code e binari. Se l'errore è nel DDL usare il rollback separato durante la finestra autorizzata e attendere il reload dello schema. Tornare a un client compatibile con i dati e le code già migrate. Prima di tornare a una PWA precedente priva di partizionamento, riconciliare ed esportare gli stati account della versione nuova: il client vecchio non li legge. Riaprire e verificare un ripristino isolato prima di qualunque intervento su dati reali.
5. **GO** con backup verificati per ogni dispositivo, coda attribuita e confermata, hash degli allegati concordanti, Realtime attivo, profilo precedente recuperato correttamente e scrittori tutti compatibili con la barriera. **NO-GO** con un dispositivo non verificato, un proprietario incerto, oggetti mancanti, coda irrisolta, vecchi writer attivi o rollback non provato.

## Ripetere TEST 003

Usare due servizi sul loopback. Il gateway su 127.0.0.1:55435 deve instradare /auth/v1 verso GoTrue e /rest/v1 verso PostgREST con PostgreSQL, schema record e policy del repository, registrazione sintetica abilitata e chiave pubblica di laboratorio. Servire la build PWA sul loopback 4177 configurandola per questo gateway. Eseguire node scripts/agent-lab.mjs e CHROME_PATH=/percorso/chromium node scripts/browser-agent-lab.mjs. I runner creano account temporanei e non accettano un endpoint remoto. Il test visuale e quello offline già presenti usano invece la build locale senza backend sulla 4176. Il laboratorio parziale verifica auth, RLS e dati, mentre Storage e Realtime richiedono prove distinte.

## Anteprima

vercel.json identifica le build ospitate anche se le variabili di sistema sono assenti. La build preview esclude le variabili Vite e imposta connect-src self. L’API journal risponde 503 senza elaborare il payload sulle preview. Prima di pubblicare verificare che il progetto usi il buildCommand del repository e che nessun override instradi richieste verso servizi di produzione.

## Regressione browser dopo l'aggiornamento

Compilare separatamente il precedente commit `c90f672` e questo branch verso lo stesso laboratorio, con `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`. Il runner usa un solo indirizzo PWA sulla porta 4177 e un profilo Chromium temporaneo con il service worker reale. Cambia la build servita conservando il profilo, prova l'export legacy e il cambio di account e verifica takeover tra schede e retry dopo un'interruzione. Per il laboratorio parziale è disponibile `--without-realtime`.

```sh
CHROME_PATH=/percorso/chromium node scripts/browser-final-validation.mjs /path/old/dist /path/new/dist
```

## Evidenza di laboratorio

- Baseline di 85 test, poi 91 test Node superati. Build Vite completata con avviso sulla dimensione del bundle.
- Due login ordinari per lo stesso proprietario hanno conteso la stessa versione su PostgreSQL tramite GoTrue e PostgREST. Una mutazione ha vinto. Il contenuto concorrente è stato preservato. Verificati completamento, tombstone, replay e visibilità del secondo account.
- Chromium desktop e viewport mobile hanno creato dati nello stesso account. Una risposta è andata persa dopo il commit reale: la coda si è svuotata al replay con un solo record. Verificati chiusura e riapertura offline, riconnessione, conflitto con l’agente, export/import di una fixture e cambio account con pull in volo. Il browser ha acquisito 525 record di archivio in tre pagine, inclusi 175 tombstone.
- Le suite visual e offline sono passate in Chromium headless con profilo temporaneo. La suite offline attende ora il rendering dell’azione del progetto. Mobile verificato tramite emulazione del viewport.
- Il laboratorio iniziale usava Auth, PostgREST e PostgreSQL con un proxy locale. La validazione finale usa runner dedicati per Storage, Realtime e aggiornamento PWA.
- Le build aggiornate acquisiscono un Web Lock per origine prima di montare l’app. La seconda scheda attende e poi legge lo stato persistito prima di iniziare. Il passaggio funziona anche offline.

### Validazione finale

- Il runner Doc ha eseguito CRUD, tombstone, CAS, isolamento fra due account e Journal sintetico tramite Auth e PostgREST reali. Storage ha restituito gli stessi byte e lo stesso SHA-256 dopo la copia e il ripristino.
- Un servizio Supabase Realtime reale ha consegnato l'inserimento dal WAL di PostgreSQL al WebSocket. Chromium ha mostrato una scrittura esterna nella PWA con le letture REST bloccate.
- Chromium ha aggiornato il service worker di un profilo esistente da `c90f672`, esportato cache e coda senza proprietario, annullato l'import nell'account di controllo e recuperato i dati nell'account verificato. La seconda scheda ha atteso il passaggio del lock offline. Il profilo ha ripreso entrambe le modifiche al riavvio, con replay singolo dopo una risposta persa.
- La barriera e il rollback sono stati esercitati soltanto in PostgreSQL locale. Il runner ha verificato rifiuto di versioni uguali, upsert precedente e atomicità del batch.
- La Cloud ha esaurito lo spazio durante l'avvio standard Docker. Le prove dei servizi hanno usato componenti ufficiali estratti dalle immagini in un laboratorio locale. L'avvio Docker completo sul terminale di Doc, il dispositivo mobile fisico e l'anteprima Vercel restano da verificare.

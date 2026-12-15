# Scritture agente e rilascio

## Contratto dati

L’agente usa il client Supabase pubblico e un JWT utente ottenuto con il login ordinario. Verifica l’identità con auth.getUser(). Per il writer proprietario, usa quell’UUID come user_id. L’accesso delegato di Doc usa le RPC descritte più avanti. La chiave pubblica da sola non autentica l’utente. Account e dispositivi conservano la versione letta insieme all’operazione. Il trasporto di riferimento è src/lib/recordTransport.js.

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

## Delega operativa di Doc

Doc usa il terminale del proprio ambiente e Supabase Auth ordinaria. Le chiamate REST usano il JWT di Doc, emesso dall’app Auth del progetto e verificato tramite `auth.getUser()`. Il terminale chiede la password senza mostrarla, tiene la sessione in memoria per il singolo comando e usa la chiave pubblicabile che l’ambiente fornisce già. Il connettore Supabase con SQL eseguito come `postgres` non partecipa al percorso operativo. [Supabase Auth](https://supabase.com/docs/reference/javascript/auth-signinwithpassword)

| Funzione in Kaizen | Record attuali | Accesso Doc |
| --- | --- | --- |
| Inbox | `inboxItems` | Lettura e scrittura |
| Prossime azioni | `nextActions` e riferimenti a `projectActions` | Lettura e scrittura |
| Calendario | `calendarItems` | Lettura e scrittura |
| Progetti e obiettivi quantitativi | `projects` e `projectActions`, con obiettivo in `projects.data.targetValue` | Lettura e scrittura, avanzamento accumulato `currentValue` in sola lettura |
| Abitudini | `habits` | Lettura e scrittura delle definizioni |
| Note, Oneiros | `sectionNotes` con `data.section === "oneiros"` | Lettura e scrittura |
| Archivio | `archiveItems` | Lettura e scrittura testuale con riferimenti esistenti preservati |
| Journaling | `sectionNotes` con `data.section === "journal"`, più `notes` e `journalAnalyses` | Sola lettura |
| Progressi | `habitLogs`, `areas` e i campi letti dai progetti | Sola lettura delle registrazioni, delle aree e dell’avanzamento accumulato |

Ritmo e Avanzamento sono viste derivate. Le classificazioni Note e Journal valgono per la riga prima e dopo ogni mutazione. Le altre sezioni, lo stato sync, gli altri spazi e i binari restano fuori dal percorso di Doc. Le regole originarie continuano ad applicarsi agli account proprietari. [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

### Consenso e prova locale

1. Creare un account Auth separato. Ognuno verifica il proprio UUID con `node scripts/doc-access.mjs "$EMAIL" identity`. Il proprietario identifica e conferma l’UUID di Doc attraverso un canale concordato. Impostare `KAIZEN_API_URL` e `KAIZEN_PUBLIC_KEY` per il progetto scelto usando configurazione locale di fiducia.
2. Con l’approvazione di attivazione, chi gestisce il database abbina una volta gli UUID verificati con una riga `public.kaizen_doc_access (doc_id, owner_id)` lasciando il valore iniziale `enabled = false`. L’account Doc dedicato non deve avere dati propri da preservare. L’abbinamento può essere preparato e provato con account sintetici in laboratorio.
3. Il proprietario autenticato confronta gli UUID in `node scripts/doc-access.mjs "$OWNER_EMAIL" access`, poi conferma personalmente `node scripts/doc-access.mjs "$OWNER_EMAIL" grant "$OWNER_UUID" "$DOC_UUID" --confirm`. Per revocare usa lo stesso comando con `revoke`. La riga rimane disabilitata. Dopo la conferma la delega è revocata anche per i JWT già emessi. La revoca attende la fine delle scritture delegate già autorizzate.
4. Dal **terminale di Doc**, applicare nel proprio laboratorio loopback prima la barriera CAS e poi `docs/proposals/kaizen-doc-access.sql` con `psql -v ON_ERROR_STOP=1 -f ...` collegato al database effimero. Il gateway deve servire GoTrue su `/auth/v1` e PostgREST su `/rest/v1`. Eseguire `node scripts/doc-activation-lab.mjs` con `KAIZEN_LAB_URL` e `KAIZEN_LAB_PUBLIC_KEY` configurati. Il runner crea tre identità sintetiche, stampa il solo SQL di abbinamento e attende la conferma del laboratorio. I successivi login, il consenso, le letture, le scritture e la revoca passano da Auth e REST. Aggiungere `--storage` con Storage effimero attivo. Dopo il test eliminare il laboratorio o revocare comunque la delega di prova se la prova si interrompe.

Comandi operativi dalla macchina di Doc, dopo il consenso:

```sh
node scripts/doc-access.mjs "$DOC_EMAIL" list "$OWNER_UUID" nextActions
node scripts/doc-access.mjs "$DOC_EMAIL" get "$OWNER_UUID" nextActions "$ID"
node scripts/doc-access.mjs "$DOC_EMAIL" put "$OWNER_UUID" nextActions "$ID" "$VERSION" "$PAYLOAD_JSON"
node scripts/doc-access.mjs "$DOC_EMAIL" complete "$OWNER_UUID" nextActions "$ID" "$VERSION"
node scripts/doc-access.mjs "$DOC_EMAIL" delete "$OWNER_UUID" nextActions "$ID" "$VERSION"
```

`list` restituisce fino a 50 record ordinati per ID, compresi i tombstone. Passare l’ultimo ID per ottenere la pagina successiva. `put` usa un oggetto con l’ID e i campi del record e accetta la versione 0 per creare. Per aggiornare partire dal payload letto e mantenere i campi protetti. Ogni mutazione controlla la versione letta e usa la stessa barriera CAS del proprietario. Il conflitto richiede rilettura e riconciliazione. Una risposta incerta richiede una rilettura prima di ogni retry. `complete` scrive `completed`, `completedAt` e `updatedAt`; una prossima azione indipendente si elimina con tombstone e scollegamento atomico degli eventi. Su un’azione di progetto `delete` la nasconde da Prossime azioni come nell’app. Per una prossima azione con un riferimento in Prima o poi, o per un progetto con azioni collegate, interviene il proprietario dall’app. Le registrazioni di un’abitudine e le modifiche che richiedono il ricalcolo dei contributi passano dal proprietario.

### Wake sintetico

Il runner prova anche `node scripts/doc-access.mjs "$DOC_EMAIL" smoke-read "$OWNER_UUID" "$FIXTURE_ID"` come processo separato senza TTY. Il comando funziona solo sul loopback con un utente `@example.test` e una prossima azione sintetica attiva con ID `doc-activation-…` e titolo `Fixture attivazione Doc`. Esegue login, verifica identità e una sola lettura del record, quindi emette il solo esito. Per la prova su un wake separato, predisporre prima fixture e consenso nel laboratorio del Dot. Il wake deve poter raggiungere quel loopback e ricevere la password sintetica tramite una pipe privata e temporanea dallo stesso ambiente. Se manca una credenziale fornita in modo sicuro al processo del wake o il laboratorio non è raggiungibile da quel processo, il percorso verificabile resta il terminale su richiesta con login interattivo. La prova non richiede cambiamenti all’automazione GTD.

## Barriera database proposta

Gli script in `docs/proposals/` sono esterni alle migrazioni Supabase. Eseguire questi comandi nel laboratorio dopo aver verificato il percorso del repository e del lab.

```sh
repo=$PWD
(cd "$lab" && supabase db query --local --file "$repo/docs/proposals/kaizen-record-write-guard.sql")
node scripts/doc-lab.mjs --guard --services
(cd "$lab" && supabase db query --local --file "$repo/docs/proposals/kaizen-doc-access.sql")
node scripts/doc-activation-lab.mjs --storage
(cd "$lab" && supabase db query --local --file "$repo/docs/proposals/kaizen-doc-access-rollback.sql")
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

1. Prima del rilascio, esportare e verificare backup, code e snapshot separati di **PC e Android**. Completare il manifest dei binari, verificare gli hash e provare il ripristino come sopra. Su un **telefono fisico** aprire l’anteprima separata in Chrome con dati sintetici. Esercitare caricamento, operazione locale, reload offline e riavvio. Per la prova Auth e sync usare solo un backend effimero con profili di prova. Lasciare installazione, origine e dati della PWA originale intatti durante lo smoke.
2. Registrare quattro approvazioni distinte: **merge**, **deploy**, **DDL**, **attivazione accesso**. Verificare PR, SHA e configurazione Vercel prima del merge. Se il merge scatena un deploy automatico di produzione, servono entrambe le prime due approvazioni prima del merge. Se il deploy è indipendente, eseguire merge dopo la sua approvazione, poi promuovere il commit verificato dopo l’approvazione deploy. Controllare build, origine e service worker del commit rilasciato.
3. Dopo il deploy e a scritture sospese, aggiornare PC e Android nello stesso profilo e sulla stessa origine. Chiudere tutte le vecchie schede e finestre, inclusa la PWA, poi riaprire in rete e verificare che la nuova build controlli la pagina. Conservare dati del sito, profili e code. Riconciliare ciascuna coda, verificare conferme server, riapertura offline e Realtime. Anche agenti e altri writer devono usare il trasporto compatibile.
4. Con tutti i writer compatibili, e solo dopo approvazione **DDL**, sospenderli durante la finestra. Applicare in ordine barriera CAS e proposta di accesso, entrambe fuori dalle migrazioni automatiche. Attendere il reload dello schema. Verificare scrittura, conflitto, coda, policy del proprietario e accesso Doc negato. L’accesso resta disabilitato durante la validazione.
5. L’**attivazione accesso** è l’ultimo passo, dopo validazione e approvazione dedicata. Il database abbina gli UUID confermati e il proprietario concede l’accesso dalla propria sessione. Registrare esito e identità, verificare lo scope e tenere disponibile il comando di revoca.
6. In caso di errore revocare l’eventuale accesso, fermare i writer e preservare backup, binari, stato e code. In una finestra DDL autorizzata rimuovere prima l’API delegata con `kaizen-doc-access-rollback.sql`, poi l’eventuale barriera col suo rollback. Attendere il reload e riconciliare le code con il client compatibile. Prima di ripristinare un client senza partizionamento, esportare gli stati account della versione nuova. Verificare un ripristino isolato prima di interventi su dati reali.
7. **GO** con backup PC e Android ripristinabili, binari verificati, smoke fisico riuscito, code attribuite e confermate, writer compatibili e rollback provato. Fermare il rilascio se manca uno di questi riscontri o l’approvazione della fase.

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

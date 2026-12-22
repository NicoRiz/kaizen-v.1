# Kaizen per Android

## Versione 3 con Firebase

[Stato del collaudo e configurazione riservata al progetto di test](../supabase/optional/fcm/README.md). La versione 2 nelle sezioni seguenti resta invariata.

## Prova con due dispositivi

[Scarica Kaizen Sync Prova](https://kaizen-v1-f9hvtynq4-kaizen2.vercel.app/Kaizen-Sync.apk) · [Apri la stessa prova sul computer](https://kaizen-v1-f9hvtynq4-kaizen2.vercel.app/)

1. Installa **Kaizen Sync Prova** su Android 9 o successivo con WebView aggiornato. Lascia attive le protezioni. È separata da Kaizen Prova e dal sito personale. Usa solo dati fittizi.
2. Usa lo stesso account di collaudo del progetto **kaizen-test** su entrambi. Se manca, il titolare del progetto può creare un unico utente fittizio confermato in [Authentication → Users → Add user → Create new user](https://supabase.com/dashboard/project/botimqgumvrmpvfdtaqj/auth/users). Scegli un indirizzo sintetico su example.test, una password unica e **Auto Confirm User** senza inviti. Non condividere la password. La registrazione dall’app richiede un indirizzo a cui Supabase consenta l’invio e la conferma via email.
3. Scrivi una voce in **Acquisizione rapida**. Deve apparire subito una sola volta nella Inbox sottostante e sul computer dopo la sincronizzazione. Ricarica per controllare.
4. Sul telefono abilita **Avvisi Android** e nella campanella, sotto **Impostazioni**, abilita **Promemoria attivi**, **Controlla modifiche a app chiusa** e **Eventi con orario**. Per azioni, scadenze e abitudini configura il singolo avviso sul telefono. Nessuna scadenza viene aggiunta ai dati.
5. Crea un evento fuori dal silenzio, almeno un’ora nel futuro. Chiudi l’app senza arresto forzato. Spostalo dal computer di altri 20 minuti, attendi e confronta i due orari. Ripeti eliminandolo. In caso di modifica urgente riapri l’app per sincronizzare.

Il progetto gratuito di collaudo è isolato. La build non legge le variabili Supabase della produzione. Le preferenze sono locali per dispositivo e account. Il piano viene sostituito dopo una lettura riuscita. Il job richiede consenso, rete e sessione verificata, e può essere disattivato. Usa le stesse regole RLS del client. Legge i campi temporali e di stato delle raccolte interessate. Con sessione assente o invalidata cancella il piano alla verifica. Con modifiche locali in attesa, rete assente o lettura incompleta resta l’ultimo piano valido. Le modifiche remote di Doc devono essere già registrate nell’account autorizzato. Non è stata collegata alcuna delega personale al progetto di prova.

Il JobScheduler richiede un intervallo di almeno 15 minuti e Android o ColorOS possono rinviarlo. Un vecchio avviso potrebbe partire o quello nuovo potrebbe andare perso. Nessuna garanzia in caso di arresto forzato. Per un aggiornamento su evento servirebbero la registrazione Android in Firebase, token revocabili associati all’account e un mittente autenticato sul server. Nessun servizio FCM attivato.

## Rilascio isolato

Per la variante Sync usare `android/build.sh --connected-test` con Python 3, il solo valore pubblicabile del progetto test in `KAIZEN_TEST_PUBLIC_KEY`, `TEST_STORE`, `TEST_PASSWORD`, `VERSION_CODE` e `UI_REVISION`. L’APK v2 usa il package `it.kaizen.syncdemo`, API 28–35 come minimo e target, e incorpora la UI 1. SHA-256 `ed612e8a7362b78a87629a356b27cf6a2728fac0893e928db3a659160b5c7361`.

Per un aggiornamento web dalla revisione Git approvata, incrementare UI_REVISION. Caricare la directory web generata nella preview Vercel protetta. In parallelo pubblicare solo sul progetto test la funzione `kaizen-test-ui` da `updates/index.ts` con `payload.ts` generato, esportando `revision` numerico e `bundle` come stringa JSON del file bundle.txt senza spazi finali. La funzione richiede la verifica di Auth sull’utente corrente e non utilizza chiavi amministrative. Il dispositivo non riceve credenziali Vercel. Questo rilascio coordinato è manuale e ripetibile da Codex. Il push del branch da solo mantiene la normale anteprima senza database.

La UI 2 è disponibile sia su Vercel sia nella funzione di test. Dopo il login, l’app controlla la revisione, verifica la firma RSA del proprio certificato, l’origine test e la progressione della versione. Applica i nuovi asset al successivo avvio del processo. Il pulsante di recupero dopo un caricamento lento ripristina gli asset dell’APK. Per codice Java o permessi cambiare VERSION_CODE e installare il binario con la stessa firma di test. Non distribuire la chiave e non riusarla per la produzione.

`node scripts/android-sync-check.mjs` usa gli asset di outputs/Kaizen-Sync.apk con il gateway locale GoTrue e PostgREST su 127.0.0.1 porta 56000, conferma automatica e schema di test con RLS. Simula la porta Android in Chromium. Verifica isolamento, login, Inbox, ricarica, lettura da un secondo client e spostamento, completamento e cancellazione a pagina mobile chiusa. Il test non dimostra la puntualità dello scheduler o la ricezione su OPPO.

## Prova locale su OPPO

1. Scarica **Kaizen-Prova.apk** dalla pagina protetta indicata nella PR. Apri il file con il programma di installazione di Android. Se il sistema lo blocca, interrompi la prova. Lascia attive le protezioni del telefono.
2. Apri **Kaizen Prova**, tocca **Prova tra 30 s** e consenti le notifiche. La prova manuale è separata dalle regole personali e funziona anche in fascia di silenzio. Per interromperla tocca **Annulla prova**.
3. Torna alla Home e rimuovi l’app dalle recenti. Controlla il pannello notifiche per **Prova Android riuscita**. L’avviso è silenzioso. Android può ritardarlo se il telefono limita le attività in background o gli orari precisi. Un arresto forzato annulla gli allarmi.

Per provare un promemoria ordinario, attiva **Avvisi Android** e **Campanella → Impostazioni → Promemoria attivi**. Inserisci una voce fittizia, toccala nella Inbox e salvala come prossima azione. Dal menu dell’azione scegli **Configura promemoria** e imposta un orario futuro fuori dalla fascia di silenzio. Completando l’azione prima dell’ora si annulla l’avviso.

Il pacchetto di collaudo ha identificatore `it.kaizen.collaudo`, firma di test, memoria locale separata e nessun permesso Internet. L’interfaccia React è contenuta nel pacchetto. Nessun account reale, nessuna connessione al database e nessun browser esterno. I dati locali vanno persi alla disinstallazione. Usa solo dati fittizi.

## Come funziona

Il WebView accetta come pagina principale l’unica origine HTTPS definita nella build. Il pacchetto locale risponde direttamente dagli asset. La build disattiva debug, accessi file/content, traffico in chiaro, contenuti misti e backup. Non modifica la gestione TLS. Un MessagePort diretto all’origine esatta della pagina principale trasporta orari, fascia di silenzio e preferenza di aggiornamento. La variante Sync accetta anche pacchetti UI firmati. Il consenso alle notifiche e la prova manuale sono controlli nativi. Non viene esposta alcuna interfaccia Java generale.

Le modifiche a eventi, azioni, progetti e abitudini ricostruiscono il piano. Per le abitudini vengono calcolati 42 giorni a ogni aggiornamento e ritorno in primo piano. Il limite complessivo è 4096 orari distinti. Android conserva gli orari locali e un unico PendingIntent immutabile. Il ricevitore rilegge il piano, raggruppa le scadenze coincidenti, consuma gli orari prima dell’invio e riprogramma il successivo anche dopo riavvio, cambio d’ora o aggiornamento del pacchetto. In fascia di silenzio rimanda gli avvisi recenti entro due ore e scarta quelli più vecchi. La puntualità dipende dalle politiche del dispositivo. Il codice usa allarmi precisi solo quando già consentiti e altrimenti usa `setAndAllowWhileIdle`.

## Compilazione e aggiornamenti

Con JDK 21, Android SDK Platform 35, Build Tools 35.0.0, Node, zip e OpenSSL installati, eseguire `npm ci` e `ANDROID_HOME=/percorso/sdk android/build.sh`. Il risultato è `outputs/Kaizen-Prova.apk`. Se mancano `TEST_STORE` e `TEST_PASSWORD` viene creata una firma effimera. Per aggiornare in-place servono la stessa identità di firma e un codice versione compatibile. Mantenere file di firma e password fuori dal repository e dalla distribuzione. Condividere esclusivamente l’APK firmato.

Per una futura versione connessa, `android/build.sh --hosted` richiede un dominio HTTPS fidato in `KAIZEN_ORIGIN` senza slash finale, un archivio di firma separato in `SIGNING_STORE`, il relativo `SIGNING_PASSWORD` e un `VERSION_CODE` crescente. È un pacchetto distinto, `it.kaizen.android`. Carica Kaizen dal dominio compilato, con la sessione utente e il protocollo di sincronizzazione del sito. Le modifiche React arrivano al caricamento online successivo al rilascio approvato. Per modificare il codice nativo occorre distribuire un aggiornamento Android firmato con la stessa chiave. Questa variante non è stata pubblicata e deve essere collaudata con account isolato prima dell’uso.

## Verifiche

`npm test` copre il calcolo delle occorrenze. `node scripts/android-web-check.mjs` usa gli asset dell’APK in Chromium con un MessagePort simulato e verifica il percorso acquisizione, Inbox, azione, promemoria, completamento. `npm run test:focus` richiede la preview isolata su localhost:4176. La consegna di sistema si verifica separatamente su Android con il flusso qui sopra.

[Allarmi Android](https://developer.android.com/develop/background-work/services/alarms) · [Permesso notifiche](https://developer.android.com/develop/ui/compose/notifications/notification-permission) · [Sicurezza del WebView](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) · [Firebase Cloud Messaging per Android](https://firebase.google.com/docs/cloud-messaging/android/get-started)

# Kaizen per Android

## Prova locale su OPPO

1. Scarica **Kaizen-Prova.apk** dalla pagina protetta indicata nella PR. Apri il file con il programma di installazione di Android. Se il sistema lo blocca, interrompi la prova. Lascia attive le protezioni del telefono.
2. Apri **Kaizen Prova**, tocca **Prova tra 30 s** e consenti le notifiche. La prova manuale è separata dalle regole personali e funziona anche in fascia di silenzio. Per interromperla tocca **Annulla prova**.
3. Torna alla Home e rimuovi l’app dalle recenti. Controlla il pannello notifiche per **Prova Android riuscita**. L’avviso è silenzioso. Android può ritardarlo se il telefono limita le attività in background o gli orari precisi. Un arresto forzato annulla gli allarmi.

Per provare un promemoria ordinario, attiva **Avvisi Android** e **Campanella → Impostazioni → Promemoria attivi**. Inserisci una voce fittizia, toccala nella Inbox e salvala come prossima azione. Dal menu dell’azione scegli **Configura promemoria** e imposta un orario futuro fuori dalla fascia di silenzio. Completando l’azione prima dell’ora si annulla l’avviso.

Il pacchetto di collaudo ha identificatore `it.kaizen.collaudo`, firma di test, memoria locale separata e nessun permesso Internet. L’interfaccia React è contenuta nel pacchetto. Nessun account reale, nessuna connessione al database e nessun browser esterno. I dati locali vanno persi alla disinstallazione. Usa solo dati fittizi.

## Come funziona

Il WebView accetta come pagina principale l’unica origine HTTPS definita nella build. Il pacchetto locale risponde direttamente dagli asset. La build disattiva debug, accessi file/content, traffico in chiaro, contenuti misti e backup. Non modifica la gestione TLS. Un MessagePort diretto all’origine esatta della pagina principale trasporta soltanto orari e fascia di silenzio. Il consenso alle notifiche e la prova manuale sono controlli nativi. Non viene esposta alcuna interfaccia Java generale.

Le modifiche a eventi, azioni, progetti e abitudini ricostruiscono il piano. Per le abitudini vengono calcolati 42 giorni a ogni aggiornamento e ritorno in primo piano. Il limite complessivo è 4096 orari distinti. Android conserva gli orari locali e un unico PendingIntent immutabile. Il ricevitore rilegge il piano, raggruppa le scadenze coincidenti, consuma gli orari prima dell’invio e riprogramma il successivo anche dopo riavvio, cambio d’ora o aggiornamento del pacchetto. In fascia di silenzio rimanda gli avvisi recenti entro due ore e scarta quelli più vecchi. La puntualità dipende dalle politiche del dispositivo. Il codice usa allarmi precisi solo quando già consentiti e altrimenti usa `setAndAllowWhileIdle`.

## Compilazione e aggiornamenti

Con JDK 21, Android SDK Platform 35, Build Tools 35.0.0, Node, zip e OpenSSL installati, eseguire `npm ci` e `ANDROID_HOME=/percorso/sdk android/build.sh`. Il risultato è `outputs/Kaizen-Prova.apk`. Se mancano `TEST_STORE` e `TEST_PASSWORD` viene creata una firma effimera. Per aggiornare in-place servono la stessa identità di firma e un codice versione compatibile. Mantenere file di firma e password fuori dal repository e dalla distribuzione. Condividere esclusivamente l’APK firmato.

Per una futura versione connessa, `android/build.sh --hosted` richiede un dominio HTTPS fidato in `KAIZEN_ORIGIN` senza slash finale, un archivio di firma separato in `SIGNING_STORE`, il relativo `SIGNING_PASSWORD` e un `VERSION_CODE` crescente. È un pacchetto distinto, `it.kaizen.android`. Carica Kaizen dal dominio compilato, con la sessione utente e il protocollo di sincronizzazione del sito. Le modifiche React arrivano al caricamento online successivo al rilascio approvato. Per modificare il codice nativo occorre distribuire un aggiornamento Android firmato con la stessa chiave. Questa variante non è stata pubblicata e deve essere collaudata con account isolato prima dell’uso.

Le modifiche remote diventano disponibili al completamento della sincronizzazione web. Con il processo chiuso il piano locale resta l’ultimo ricevuto. Per modifiche da Doc a processo chiuso servirebbero un progetto Firebase Android autorizzato, registrazione e revoca dei token per account, un mittente autenticato lato server e un flusso sicuro per ricalcolare i promemoria senza trasferire sessioni utente al codice nativo. Nessun progetto Firebase, job di rete o credenziale amministrativa è stato configurato.

## Verifiche

`npm test` copre il calcolo delle occorrenze. `node scripts/android-web-check.mjs` usa gli asset dell’APK in Chromium con un MessagePort simulato e verifica il percorso acquisizione, Inbox, azione, promemoria, completamento. `npm run test:focus` richiede la preview isolata su localhost:4176. La consegna di sistema si verifica separatamente su Android con il flusso qui sopra.

[Allarmi Android](https://developer.android.com/develop/background-work/services/alarms) · [Permesso notifiche](https://developer.android.com/develop/ui/compose/notifications/notification-permission) · [Sicurezza del WebView](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) · [Firebase Cloud Messaging per Android](https://firebase.google.com/docs/cloud-messaging/android/get-started)

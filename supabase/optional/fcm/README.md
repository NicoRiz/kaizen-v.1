# Promemoria Android su kaizen-test

**Stato della prova** · Il progetto di test ha lo schema privato, pg_cron, pg_net e la funzione Edge `kaizen-fcm`. Il minuto ricorrente è disarmato. Nessun account Firebase collegato, nessun invio dal server. L’APK 3 è compilato con la stessa firma di prova della versione 2. Lasciare attiva la versione precedente durante la prova in corso. La [preview desktop 3](https://kaizen-v1-ao2ov2d7s-kaizen2.vercel.app/) è protetta e separata. Il canale di aggiornamento degli APK precedenti è invariato.

## Collegamento iniziale

Il primo passo del proprietario è registrare in [Firebase Console](https://console.firebase.google.com/) un’app Android di prova con il nome pacchetto esatto **it.kaizen.syncdemo** su un progetto gratuito Spark, senza fatturazione, Analytics o Cloud Functions. Non inviare file privati o chiavi in chat.

Per completare il collegamento serve anche un’identità di invio. Chi amministra il progetto deve abilitare Firebase Cloud Messaging API v1 e predisporre nel solo progetto di test un account di servizio `kaizen-fcm-test` con il solo permesso `cloudmessaging.messages.create`. Niente ruolo Editor o Firebase Admin. Non usare identità di produzione. Se le chiavi sono vietate, fermarsi e usare un’identità gestita approvata. Non disattivare le protezioni.

In un ambiente autorizzato con Supabase CLI già collegata, il responsabile dei segreti può caricare la configurazione in una sola operazione. Il comando richiede il file client Android e il JSON privato dell’identità limitata, conservati fuori dal repository.

```sh
python3 scripts/configure-fcm-test.py ID_PROGETTO_TEST /percorso/privato/google-services.json /percorso/privato/service-account.json
```

Il comando prepara soltanto il secret Edge `KAIZEN_FCM_TEST` nel progetto di collaudo. L’app riceve dopo autenticazione solo i quattro identificativi del client Android. Il server usa OAuth a vita breve con ambito firebase.messaging. Nessuna chiave privata nel dispositivo. Revocare o ruotare l’identità di prova a fine collaudo.

## Attivazione e verifica dopo il collegamento

- Solo dopo la fine della prova precedente e con consenso all’invio, abilitare `enable.sql` su kaizen-test. Non eseguire sul progetto personale. Per sospendere il minuto usare `select cron.unschedule('kaizen-fcm-test-minute')`. L’APK deve essere aggiornato una volta per aggiungere il servizio Firebase nativo. Le successive revisioni solo React possono continuare a usare il canale firmato.
- Una sola volta, sul desktop 3 nella campanella abilitare **Condividi regole con Android**. Nell’APK 3 abilitare notifiche Android, promemoria e **Push Android**. Verificare lo stato di registrazione. Il comando sostituisce gli allarmi e il controllo periodico per quel profilo. La fascia di silenzio, il permesso, l’attivazione di tutti gli eventi con orario e il fuso sono locali al telefono.
- Da calendario basta configurare l’anticipo una volta. La prima sincronizzazione importa le regole locali mancanti, poi le modifiche interessano solo la voce selezionata. Un evento spostato con lo stesso ID da Doc conserva la regola. Se **Eventi con orario** è abilitato, il campo facoltativo numerico `calendarItems.data.reminderLead` di un evento autorizzato può indicare 0, 10, 30, 60 o 1440 minuti. In sua assenza vale 0. Una regola personale, anche sospesa, prevale. Nessuna estensione dei permessi Doc. Nessuna scadenza automatica.
- Per il collaudo finale usare un nuovo evento sintetico, con autorizzazione separata. Verificare il nuovo orario e l’assenza dell’avviso precedente con APK chiuso, poi completamento e revoca. Il telefono deve avere Google Play Services funzionanti e accesso alla rete. Dopo cambio fuso o rotazione del token riaprire l’app per aggiornare la registrazione. Un arresto forzato, restrizioni di ColorOS, dati non ancora sincronizzati e ritardi di rete possono impedire il recapito.

## Come viene evitato l’avviso precedente

La versione 2 salva l’anticipo nella memoria del singolo profilo sul dispositivo. JobScheduler chiede almeno 15 minuti, senza limite massimo. Dopo l’orario, la proiezione Android scarta gli istanti già trascorsi. Fino alla sostituzione resta il vecchio piano. Un avviso alle 16:00 può quindi indicare sia il vecchio anticipo di 30 minuti sia l’avviso all’inizio del nuovo evento.

La versione 3 rilegge dal server i record correnti del proprietario ogni minuto. Una modifica o cancellazione già sincronizzata invalida il vecchio orario. Il recupero dei ritardi è limitato a 10 minuti. Il worker usa un ticket casuale monouso di 50 secondi e ricontrolla la scadenza dopo OAuth. Solo la seconda conferma fornisce il token al worker. Il dispositivo filtra per associazione, scadenza, fascia di silenzio e identificativo di consegna. Nessun titolo, ID del record o testo privato viaggia nel messaggio. Un invio già consegnato a Google non è ritirabile. TTL 90 secondi. Una risposta positiva di FCM indica accettazione, senza prova di visualizzazione.

Le funzioni pubbliche di gestione richiedono JWT utente e controllo di proprietà. La funzione Edge ha verifica JWT del gateway disattivata perché il cron usa un ticket, mentre `/config` verifica esplicitamente l’utente con Auth. L’utente non può leggere la tabella dei token. Spegnere Push, revocare dal dispositivo o uscire disattiva il legame nativo. Il server rimuove anche registrazioni senza sessione e token UNREGISTERED. Se una modifica risulta in attesa, il server usa ancora l’ultima regola confermata.

## Evidenza riproducibile

- `android/build.sh --fcm-test` con le variabili della variante connessa, Gradle 8.11.1, JDK 21, SDK e Build Tools 35. La firma della v2 deve essere conservata fuori dal repository. L’APK ha versione 3 e UID applicativo invariato.
- `npm test` e `node scripts/android-sync-check.mjs --fcm` per client, autenticazione e PostgREST su loopback con schema di prova e setup.sql. Porta nativa e token simulati.
- `KAIZEN_FCM_LAB=/workspace/scratch/fcm node scripts/fcm-integration.mjs` con PostgreSQL 17 isolato su socket locale porta 55444, database integration, schema Supabase di laboratorio, pg_net e setup.sql. Il test annulla la transazione prima che la coda HTTP sia visibile. Verifica le 15:30 nel fuso di Roma, invalidazione, ripetizione e revoca. Il provider è simulato.
- Per un ambiente test nuovo installare pg_net e pg_cron prima di setup.sql e distribuire index.ts e worker.js come funzione kaizen-fcm. In questo ambiente sono già predisposti. Nessuna migrazione automatica di produzione.

[Firebase Android](https://firebase.google.com/docs/cloud-messaging/android/client) · [Priorità e limiti](https://firebase.google.com/docs/cloud-messaging/android/message-priority) · [HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) · [Prezzi](https://firebase.google.com/pricing) · [Supabase Cron](https://supabase.com/docs/guides/functions/schedule-functions)

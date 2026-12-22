# Promemoria Android su kaizen-test

[Scarica APK 3 di prova](https://kaizen-v1-az6uiicc0-kaizen2.vercel.app/) · [Desktop 3](https://kaizen-v1-ao2ov2d7s-kaizen2.vercel.app/)

**Stato del collegamento** · La configurazione del client è stata verificata e caricata sulla funzione kaizen-fcm di kaizen-test. L’APK 3 può aggiornare il 2 senza disinstallazione. Il pacchetto e il certificato coincidono. Il progetto Supabase di test ha lo schema privato, pg_cron e pg_net. Il mittente e il minuto di invio restano disattivati. Nessuna modifica in produzione.

**Prova di registrazione su OPPO** · Apri Kaizen Sync Prova con il solo account di test. Attiva Avvisi Android. Nella campanella, sotto Impostazioni, attiva Promemoria attivi e Push Android. Attendi «Telefono registrato su Firebase». Se non compare, non trasmettere token o file privati. Fino all’abilitazione del mittente gli invii sono sospesi. Per riavere gli avvisi locali spegni Push Android. Non ripetere ancora la prova di spostamento dell’evento.

## Configurazione Android

La configurazione pubblica del client viene caricata sul canale HTTPS autenticato di kaizen-test su consenso. Non occorre ricompilare l’APK per completare il trasferimento del file. Il pacchetto accetta esclusivamente il progetto kaizen-sync-demo. Lo script seguente verifica progetto, package, App ID Android e formato della chiave pubblica. Scrive solo i quattro identificativi client in un file privato fuori dal repository, senza stamparli.

```sh
python3 scripts/firebase-client.py /percorso/privato/google-services.json /percorso/privato/client.ts
```

Distribuire sul solo progetto di test la funzione kaizen-fcm con index.ts, worker.js e il file generato come client.ts al posto del segnaposto vuoto. Non commettere la configurazione. Il client passa il token a una RPC vincolata alla sessione Supabase. Lo stato «Telefono registrato su Firebase» conferma il token e il salvataggio, senza dimostrare la ricezione. Durante questa modalità gli avvisi locali per le stesse regole sono sospesi. Per ripristinarli disattivare Push Android.

## Autorizzazione del mittente

Usare esclusivamente un’identità Google dedicata `kaizen-fcm-test` nel progetto di prova `kaizen-sync-demo`. Abilitare l’API Firebase Cloud Messaging v1. Assegnare all’identità un ruolo personalizzato con il solo permesso `cloudmessaging.messages.create`, senza ruoli Editor o amministrativi. Niente fatturazione o Cloud Functions.

Se le politiche del progetto consentono chiavi di test, chi amministra i segreti salva direttamente il JSON della sola identità limitata nel [deposito dei segreti di kaizen-test](https://supabase.com/dashboard/project/botimqgumvrmpvfdtaqj/functions/secrets), nome `KAIZEN_FCM_SENDER`. Non copiarlo nella conversazione, nei sorgenti, nell’APK o in Vercel. Non utilizzare chiavi di produzione. Se le chiavi sono vietate fermarsi senza cambiare le protezioni. OAuth usa il solo ambito firebase.messaging. Revocare la credenziale al termine della prova.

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
- Per un ambiente test nuovo installare pg_net e pg_cron prima di setup.sql e distribuire index.ts, worker.js e il client.ts generato come funzione kaizen-fcm. In questo ambiente sono già predisposti. Nessuna migrazione automatica di produzione.

[Firebase Android](https://firebase.google.com/docs/cloud-messaging/android/client) · [Priorità e limiti](https://firebase.google.com/docs/cloud-messaging/android/message-priority) · [HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api) · [Prezzi](https://firebase.google.com/pricing) · [Supabase Cron](https://supabase.com/docs/guides/functions/schedule-functions)

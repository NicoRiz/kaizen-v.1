# Installazione e aggiornamenti di Kaizen

Su OPPO Reno 12 Pro apri l’indirizzo HTTPS stabile in Chrome, apri il menu ⋮, scegli **Aggiungi a schermata Home** e poi **Installa**. Quando Chrome propone l’installazione, puoi anche aprire lo stato di sincronizzazione e scegliere **Installa Kaizen**. Apri l’icona e accedi al tuo account. La preview protetta serve per dati di prova locali. Per ritrovare i dati sincronizzati, usa il dominio stabile dopo il rilascio approvato.

Dalla campanella scegli **Nuovo promemoria** oppure apri il menu di un’azione, un evento o un’abitudine. In **Impostazioni** scegli la fascia di silenzio. Con il servizio configurato, **Attiva notifiche push** richiede il permesso di Android. Per interrompere la consegna usa **Revoca push**. Se l’app indica una sincronizzazione in sospeso, riaprila con una connessione attiva. Il fuso orario si aggiorna al ritorno su Kaizen. Gli orari sono locali al dispositivo.

## Scelta della piattaforma

| Percorso | Installazione e fiducia | Aggiornamenti e notifiche |
| --- | --- | --- |
| PWA e WebAPK | Chrome può generare il pacchetto Android per il sito HTTPS. L’effettiva modalità dipende dal browser e dal dispositivo. | Le modifiche web passano da GitHub e Vercel allo stesso indirizzo. Chrome gestisce il pacchetto. Web Push richiede consenso, service worker e invio dal server. |
| Trusted Web Activity | Richiede shell firmata, verifica del dominio con Digital Asset Links e distribuzione dell’APK. | Il contenuto segue il sito. Le modifiche native richiedono aggiornamenti del pacchetto e una firma compatibile. |
| App nativa | Richiede build, firma, distribuzione e manutenzione di un secondo client. | Consente integrazioni Android e promemoria locali soggetti ai limiti del sistema. Le modifiche del client richiedono rilascio del binario. |

Kaizen usa la PWA. Il codice web si aggiorna riaprendo il sito online dopo un rilascio approvato. Una sessione già aperta può richiedere una ricarica. L’app non forza una ricarica durante la scrittura. Il recapito dipende dalla rete, dal browser e dalle impostazioni di Android. Il dispositivo spento, un arresto forzato o il risparmio energetico possono impedire un avviso puntuale.

[WebAPK su Android](https://web.dev/articles/webapks) · [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity) · [Aggiornamenti Android](https://developer.android.com/google/play/app-updates) · [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)

## Calendario

- Da Google Calendar abbiamo ripreso cambio vista, pulsante Oggi e accesso diretto alla data. [Guida Google](https://support.google.com/calendar/answer/6110849?co=GENIE.Platform%3DAndroid&hl=it)
- Da Calendario su iPhone abbiamo ripreso i giorni con indicatori e l’elenco leggibile sotto il mese su schermi piccoli. [Guida Apple](https://support.apple.com/it-ch/guide/iphone/iphfd1054569/26/ios/26)
- Da Outlook abbiamo ripreso l’agenda cronologica. Kaizen mostra 30 giorni e salta le date senza eventi. [Guida Microsoft](https://support.microsoft.com/it-it/outlook/outlook-for-ios-and-android-quick-start)

Per pianificare un nuovo evento, seleziona la data, tocca **+ Evento** e scegli l’ora di inizio. Puoi impostare una durata con un tocco e creare 2, 4 o 8 occorrenze settimanali. Sono record indipendenti, modificabili singolarmente. La scelta del promemoria alla creazione si applica alla prima occorrenza.

## Attivazione separata del servizio

Il codice del servizio è predisposto. La preview Vercel esclude le variabili client e blocca le connessioni esterne. Il collaudo completo con un telefono richiede un’origine HTTPS stabile e autorizzata con Supabase configurato.

1. Su un ambiente isolato con lo schema di Kaizen, applicare manualmente [lo schema aggiuntivo](../../supabase/optional/kaizen-push.sql). Assegnare una password casuale al solo ruolo `kaizen_dispatcher`. Il sito usa la sessione utente e due RPC con controllo del proprietario. Il dispatcher può ritirare e confermare le consegne senza accesso diretto ai record.
2. Creare una coppia VAPID, conservare la parte privata tra i segreti server e configurare in Vercel `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `KAIZEN_PUSH_DB` (URI del pooler TLS del ruolo dedicato), `KAIZEN_PUSH_TOKEN` (casuale, almeno 32 caratteri). Esporre al client solo `VITE_VAPID_PUBLIC_KEY` per il push. Fare una nuova build. Le chiavi di test sono effimere.
3. Abilitare pg_cron, pg_net e Vault nell’ambiente isolato. In Vault impostare `kaizen_push_token` con lo stesso valore e `kaizen_push_url` sull’URL HTTPS di `/api/push` raggiungibile dal job. La protezione Vercel della preview richiede anche un canale autenticato per l’automazione. Verificare le quote gratuite disponibili. Applicare [il job opzionale](../../supabase/optional/kaizen-push-cron.sql) solo dopo il collaudo del servizio. Per fermare il job eseguire `select cron.unschedule('kaizen-push-minute')` nell’ambiente in cui è attivo.
4. Verificare sul telefono con una singola voce di prova. Chiudere l’app senza forzarne l’arresto, attendere l’orario e controllare anche revoca, silenzio e completamento da desktop. Il server controlla i record sincronizzati ogni minuto, raggruppa le occorrenze simultanee e recupera gli avvisi recenti entro due ore. L’accettazione del fornitore conferma l’invio. La visualizzazione sul telefono richiede verifica separata.

[Supabase Cron](https://supabase.com/docs/guides/cron) · [Chiamate pianificate e Vault](https://supabase.com/docs/guides/functions/schedule-functions) · [Limiti Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing)

## Prove riproducibili

Compilare con `KAIZEN_VERCEL_BUILD=1 VERCEL_ENV=preview npm run build` e avviare `npm run preview -- --port 4176`. Sono disponibili `npm test`, `npm run test:focus`, `node scripts/pwa-install-check.mjs`, `node scripts/calendar-notes-check.mjs` e `node scripts/projects-check.mjs`.

Per `node scripts/push-lab.mjs` usare esclusivamente un PostgreSQL vuoto e temporaneo su loopback porta 55439. Caricare prima `scripts/push-lab-setup.sql` e poi `supabase/optional/kaizen-push.sql`. Il laboratorio usa identità fittizie, prepara e decifra il messaggio Web Push e simula la rete del fornitore con Chrome DevTools a pagina chiusa. Il test non invia richieste a FCM. Eliminare l’istanza temporanea dopo il collaudo.

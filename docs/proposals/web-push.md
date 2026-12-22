# Promemoria con Kaizen chiuso

La versione corrente verifica i promemoria finché la pagina o la PWA rimangono caricate. Il browser può sospendere una pagina in secondo piano. Al ritorno su Kaizen vengono recuperati gli avvisi maturati nelle ultime due ore. Per le abitudini vale il giorno locale. Gli avvisi recenti sono visibili per sette giorni. Impostazioni e cronologia dei promemoria sono locali al profilo del browser e separate dal dataset sincronizzato e dai backup delle attività. L’avviso di sistema è facoltativo, generico e silenzioso. Più avvisi simultanei producono una sola notifica di sistema e l’intervallo minimo fra notifiche di sistema è di 30 minuti.

Per offrire Web Push a pagina chiusa, serve una fase separata su un ambiente Supabase e Vercel isolato.

1. Registrare una sottoscrizione Push API per dispositivo dopo il consenso esplicito. Usare una coppia VAPID generata con una libreria mantenuta e conservare la chiave privata sul server.
2. Predisporre una migrazione per sottoscrizioni, orari e occorrenze di invio, con proprietà per utente, RLS, revoca per dispositivo e rimozione automatica delle sottoscrizioni scadute. Raccogliere il minimo necessario per la consegna. Conservare titoli, contenuti e nomi delle azioni fuori dal payload.
3. Usare un job autenticato con cadenza compatibile con gli orari richiesti. Calcolare le ricorrenze in base al fuso IANA del dispositivo, applicare le ore di silenzio e deduplicare per occorrenza. Un calendario spostato o un’azione completata prima dell’invio devono aggiornare la coda. Verificare quote, costo e frequenza prima di scegliere il job. Vercel limita il cron Hobby a una volta al giorno, con un margine fino a un’ora.
4. Gestire l’evento `push` nel service worker per mostrare un avviso generico. Provare consenso negato e revocato, logout, cambio di fuso e ora legale, dispositivi multipli, scheda chiusa, risparmio energetico e riapertura. I dispositivi spenti o irraggiungibili non possono ricevere all’orario previsto.

[Documentazione MDN della Push API](https://developer.mozilla.org/en-US/docs/Web/API/Push_API) · [Limiti dei cron Vercel](https://vercel.com/docs/cron-jobs/usage-and-pricing)

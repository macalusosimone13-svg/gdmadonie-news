import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';

// La corsa per il presidente: stima per schieramento, non per singolo nome.
// I numeri li calcola il database (termometro_presidente) partendo dall'ultima
// stima pubblicata, quindi si aggiornano da soli.

const num = (n) => String(n).replace('.', ',');
const COLORE = { cdx: '#2F5BD8', csx: '#D7263D', deluca: '#2E8B57', lavardera: '#E08A00', altri: '#8A91A6' };
const TESTI = {
  1: { titolo: 'Campo largo unito, De Luca da solo', nota: 'Vale se il campo largo trova un candidato comune, La Vardera compreso.' },
  2: { titolo: 'La Vardera corre da solo', nota: 'Il campo largo si divide e ha un altro candidato, per esempio Cracolici.' },
  3: { titolo: 'De Luca con il centrodestra', nota: 'Ipotesi: circa tre elettori di De Luca su quattro lo seguono.' }
};

const verdetto = (righe) => {
  const [a, b] = righe.filter((r) => r.area !== 'altri').sort((x, y) => y.valore - x.valore);
  const distanza = Math.round((a.valore - b.valore) * 10) / 10;
  return distanza <= Math.max(a.margine, b.margine) ? 'Testa a testa' : `${a.nome} avanti`;
};

export default function TermometroPresidente({ className = '' }) {
  const { data } = useQuery({
    queryKey: ['termometro-presidente'],
    queryFn: async () => {
      const { data: d, error } = await supabase.rpc('termometro_presidente');
      if (error) { console.error('[supabase] termometro_presidente', error); return null; }
      return d;
    },
    staleTime: 30 * 60 * 1000
  });
  const scenari = (data?.scenari || []).filter((s) => TESTI[s.id]);

  return (
    <div className={`sondaggi-card ${className}`}>
      <h2>La corsa per il presidente</h2>
      <div className="card-meta">Vince chi prende più voti, anche uno solo in più. Non c'è ballottaggio.</div>
      {scenari.length > 0 &&
      <>
          <div className="termo-fonti"><b>I candidati non sono ancora ufficiali.</b> Stimiamo gli schieramenti, non le singole persone, in tre situazioni possibili.</div>
          {scenari.map((s) =>
        <section className="termo-pres" key={s.id}>
              <h3>{TESTI[s.id].titolo}</h3>
              <b className="termo-pres-esito">{verdetto(s.righe)}</b>
              {s.righe.map((r) =>
          <div className="termo-voto" key={r.nome}>
                  <div className="termo-riga-testa"><span>{r.nome}</span><span><b>{num(r.valore)}%</b>{r.min != null && <small> · tra {num(r.min)} e {num(r.max)}</small>}</span></div>
                  <div className="termo-range"><span className="termo-band pieno" style={{ left: 0, width: `${r.valore / 60 * 100}%`, background: COLORE[r.area] }} /></div>
                </div>
          )}
              <p>{TESTI[s.id].nota}</p>
            </section>
        )}
        </>}
      <div className="termo-piccolo">Come la calcoliamo: partiamo dalla stima delle liste e la correggiamo con il voto vero del 2017 e del 2022. Il centrodestra prese meno delle sue liste (Schifani 42,1% contro 49,9%), i leader con una lista propria di più (De Luca 24% contro 18,1%). Sono solo due elezioni: è una stima molto incerta. I sondaggi sui singoli nomi sono in «Candidati Sicilia».</div>
    </div>);
}

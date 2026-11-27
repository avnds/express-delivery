'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { readOffline, writeOffline, type OfflineCompletion } from '@/lib/courier-offline';
import { CourierDeliveryCard } from '@/components/courier/CourierDeliveryCard';
//import { Truck, DollarSign, Loader2 } from 'lucide-react';
import { Truck, DollarSign, Loader2, LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import PushNotificationButton from '@/components/PushNotificationButton';

interface Delivery {
  id: string;
  tracking_code: string;
  recipient_name: string;
  address: string;
  lat?: number | string;
  lng?: number | string;
  status: 'PENDING' | 'IN_TRANSIT' | 'DELIVERED' | 'CANCELLED';
  phone?: string | null;
  completion_notes?: string | null;
  delivery_fee?: number | null;
}

export default function CourierPage() {
  const router = useRouter();
  const [online, setOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncError, setSyncError] = useState('');
  const busy = useRef(false);
  const account = useRef('');
  const queue = useRef<OfflineCompletion[]>([]);
  const snapshot = useRef<Delivery[]>([]);
  const fetchVersion = useRef(0);
  const [localCount, setLocalCount] = useState<number | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const previousDeliveryIdsRef = useRef<string[]>([]);
  const isFirstLoadRef = useRef(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playNotificationSound = useCallback(() => {
    try {
      if (!audioRef.current) {
        audioRef.current = new Audio('/sounds/nova-entrega.mp3');
        audioRef.current.volume = 1;
      }

      audioRef.current.currentTime = 0;

      audioRef.current.play().catch((error) => {
        console.warn('Não foi possível reproduzir o som:', error);
      });
    } catch (error) {
      console.warn('Erro ao reproduzir som de notificação:', error);
    }
  }, []);

  const fetchDeliveries = useCallback(async (isSilent = false) => {
    const version = ++fetchVersion.current;
    if (!isSilent) setIsLoading(true);

    try {
      const res = await fetch('/api/deliveries', {
        cache: 'no-store',
      });

      if (version !== fetchVersion.current) return;
      if (!res.ok) { setSyncError('Falha ao consultar entregas: HTTP ' + res.status); return; }
      if (res.ok) {
        const owner = res.headers.get('X-Courier-Account');
        if (!owner) {
          const data: Delivery[] = await res.json();
          setSyncError('API sem identificação da conta; lista offline não atualizada.');
          setDeliveries(data.filter(d => d.status !== 'DELIVERED' && d.status !== 'CANCELLED'));
          return;
        }
        if (account.current !== owner) {
          account.current = owner;
          queue.current = [];
          try {
            sessionStorage.setItem('rotix-courier-account', owner);
            const saved = await readOffline<Delivery>(owner);
            queue.current = saved?.pending ?? [];
          } catch (error) {
            console.warn('Armazenamento local indisponível', error);
          }
          setPendingCount(queue.current.length);
        }
        const data: Delivery[] = await res.json();

        if (version !== fetchVersion.current) return;
        const filteredDeliveries = data.filter(
          (d) =>
            d.status !== 'DELIVERED' &&
            d.status !== 'CANCELLED'
        );

        const currentIds = filteredDeliveries.map(
          (delivery) => delivery.id
        );

        if (!isFirstLoadRef.current) {
          const hasNewDelivery = currentIds.some(
            (id) =>
              !previousDeliveryIdsRef.current.includes(id)
          );

          if (hasNewDelivery) {
            playNotificationSound();
          }
        }

        previousDeliveryIdsRef.current = currentIds;
        isFirstLoadRef.current = false;

        snapshot.current = filteredDeliveries;
        try { await writeOffline(owner, { deliveries: snapshot.current, pending: queue.current }); const verified = await readOffline<Delivery>(owner); setLocalCount(verified?.deliveries.length ?? 0); if (verified?.deliveries.map(d => d.id).join(',') !== filteredDeliveries.map(d => d.id).join(',')) setSyncError('Lista local divergente da API.'); } catch (error) { setSyncError('Não foi possível atualizar a lista offline.'); console.warn('Cache offline indisponível', error); }
        if (version === fetchVersion.current) setDeliveries(filteredDeliveries.filter(d => !queue.current.some(q => q.id === d.id)));
      }
    } catch (error) {
      setSyncError('Não foi possível carregar as entregas.');
      console.error(
        'Erro ao carregar entregas do entregador:',
        error
      );
    } finally {
      if (!isSilent) setIsLoading(false);
    }
  }, [playNotificationSound]);

  useEffect(() => {
    // Recupera somente a conta desta sessão do navegador.
    const restore = async () => {
      try {
        if (!navigator.onLine) {
          const owner = sessionStorage.getItem('rotix-courier-account');
          if (owner) {
            const saved = await readOffline<Delivery>(owner);
            if (saved) {
              account.current = owner;
              queue.current = saved.pending;
              snapshot.current = saved.deliveries;
              setPendingCount(saved.pending.length);
              setLocalCount(saved.deliveries.length);
              setDeliveries(saved.deliveries.filter(d => !saved.pending.some(q => q.id === d.id)));
            }
          }
          setIsLoading(false);
        } else await fetchDeliveries();
      } catch { setIsLoading(false); }
    };
    void restore();

    // Escuta eventos enviados pelo Service Worker
    const handleServiceWorkerMessage = (
      event: MessageEvent
    ) => {
      if (
        event.data?.type !== 'DATA_CHANGED' &&
        event.data?.type !== 'NEW_DELIVERY'
      ) {
        return;
      }

      console.log(
        '[Rotix] Evento de sincronização recebido:',
        event.data
      );

      // O Push apenas dispara uma nova busca.
      // A API continua sendo a fonte oficial dos dados.
      fetchDeliveries(true);
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener(
        'message',
        handleServiceWorkerMessage
      );
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener(
          'message',
          handleServiceWorkerMessage
        );
      }
    };
  }, [fetchDeliveries]);

  const syncPending = useCallback(async () => {
    if (busy.current || !account.current || !navigator.onLine || !queue.current.length) return;
    busy.current = true;
    try {
      const check = await fetch('/api/deliveries', { cache: 'no-store' });
      if (!check.ok || check.headers.get('X-Courier-Account') !== account.current) { setSyncError('Não foi possível validar a conta: HTTP ' + check.status); return; }
      while (queue.current.length) {
        const action = queue.current[0];
        const res = await fetch(`/api/deliveries/${action.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Courier-Account': account.current },
          body: JSON.stringify(action.payload),
        });
        if (!res.ok) {
          setSyncError('Conclusão pendente: servidor retornou ' + res.status);
          break;
        }
        const remaining = queue.current.slice(1);
        await writeOffline(account.current, { deliveries: snapshot.current.filter(d => d.id !== action.id), pending: remaining });
        queue.current = remaining;
        snapshot.current = snapshot.current.filter(d => d.id !== action.id);
        setPendingCount(remaining.length);
        setSyncError('');
      }
      await fetchDeliveries(true);
    } catch { setSyncError('Aguardando conexão para sincronizar.'); }
    finally { busy.current = false; }
  }, [fetchDeliveries]);

  useEffect(() => {
    if (online && pendingCount > 0) void syncPending();
  }, [online, pendingCount, syncPending]);

  useEffect(() => {
    const update = () => { setOnline(navigator.onLine); if (navigator.onLine) { if (queue.current.length) void syncPending(); else void fetchDeliveries(true); } };
    setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, [syncPending, fetchDeliveries]);

  const handleUpdateStatus = async (
    id: string,
    newStatus: 'IN_TRANSIT' | 'DELIVERED',
    extraData?: {
      completion_notes?: string;
      delivery_fee?: number;
    }
  ) => {
    try {
      const coordinates = newStatus === 'DELIVERED' && navigator.geolocation
        ? await new Promise<{ latitude?: number; longitude?: number }>((resolve) => {
            const fallback = window.setTimeout(() => resolve({}), 6000);
            navigator.geolocation.getCurrentPosition(
              ({ coords }) => { window.clearTimeout(fallback); resolve({ latitude: coords.latitude, longitude: coords.longitude }); },
              () => { window.clearTimeout(fallback); resolve({}); },
              { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
            );
          })
        : {};
      if (newStatus === 'DELIVERED') {
        if (!account.current || !snapshot.current.some(d => d.id === id && d.status === 'IN_TRANSIT')) {
          alert('Entrega não disponível para conclusão local.');
          return;
        }
        if (busy.current) { alert('Sincronização em andamento. Tente novamente.'); return; }
        if (queue.current.some(q => q.id === id)) return;
        const pending: OfflineCompletion[] = [...queue.current, { id, payload: { status: 'DELIVERED', completion_notes: extraData?.completion_notes, ...coordinates } }];
        await writeOffline(account.current, { deliveries: snapshot.current, pending });
        queue.current = pending;
        setPendingCount(pending.length);
        setDeliveries(previous => previous.filter(d => d.id !== id));
        void syncPending();
        return;
      }
      if (!navigator.onLine) { alert('Conecte-se para coletar uma entrega.'); return; }
      const res = await fetch(`/api/deliveries/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          status: newStatus,
          ...extraData,
          ...coordinates,
        }),
      });

      if (res.ok) {
        fetchDeliveries(true);
      } else {
        alert('Falha ao atualizar o status.');
      }
    } catch {
      setSyncError('Não foi possível salvar a conclusão local. Tente novamente.');
      alert('Não foi possível salvar a alteração. Tente novamente.');
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
      });
    } finally {
      router.push('/login');
      router.refresh();
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      <div className="max-w-md mx-auto p-4 space-y-4">
        <div className="bg-white rounded-2xl p-3 border border-slate-200">
          <PushNotificationButton />
        </div>

        <div role="status" className="rounded-xl border p-3 text-sm">
          {online ? 'Online' : 'Offline'} · {pendingCount} conclusão(ões) pendente(s)
          {syncError && <p>{syncError}</p>}
          <p>Cache local: {localCount === null ? 'não verificado' : localCount + ' entrega(s)'} · revisão 2</p>
          {online && pendingCount > 0 && <button type="button" onClick={() => void syncPending()} className="underline ml-2">Sincronizar agora</button>}
        </div>
        {isLoading ? (
          <div className="flex flex-col items-center justify-center p-8 text-slate-400 text-xs gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-[#002B5C]" />
            <span>
              Buscando entregas disponíveis...
            </span>
          </div>
        ) : deliveries.length === 0 ? (
          <div className="bg-white p-8 rounded-2xl text-center text-slate-400 text-xs font-medium border border-slate-200">
            Nenhuma entrega encontrada!
          </div>
        ) : (
          deliveries.map((delivery) => (
            <CourierDeliveryCard
              key={delivery.id}
              id={delivery.id}
              trackingCode={delivery.tracking_code}
              recipientName={delivery.recipient_name}
              address={delivery.address}
              lat={
                delivery.lat
                  ? Number(delivery.lat)
                  : undefined
              }
              lng={
                delivery.lng
                  ? Number(delivery.lng)
                  : undefined
              }
              status={delivery.status}
              phone={delivery.phone}
              completionNotes={delivery.completion_notes}
              deliveryFee={delivery.delivery_fee}
              onUpdateStatus={handleUpdateStatus}
            />
          ))
        )}
      </div>
    </div>
  );
}
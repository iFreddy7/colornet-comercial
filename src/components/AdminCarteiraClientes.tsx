import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

type Vendedor = { id: string; nome: string; codigo_protheus: string | null; ativo: boolean }
type ClienteCarteira = {
  id: string
  codigo: string
  loja: string | null
  razao_social: string
  nome_fantasia: string | null
  vendedor_id: string | null
}

export function AdminCarteiraClientes({ vendedores }: { vendedores: Vendedor[] }) {
  const [termo, setTermo] = useState('')
  const [resultados, setResultados] = useState<ClienteCarteira[]>([])
  const [cliente, setCliente] = useState<ClienteCarteira | null>(null)
  const [novoVendedorId, setNovoVendedorId] = useState('')
  const [confirmando, setConfirmando] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const buscaSeq = useRef(0)

  const vendedoresAtivos = useMemo(() => vendedores.filter((item) => item.ativo), [vendedores])
  const atual = cliente ? vendedores.find((item) => item.id === cliente.vendedor_id) : null
  const destino = vendedoresAtivos.find((item) => item.id === novoVendedorId) || null

  useEffect(() => {
    const seq = ++buscaSeq.current
    const busca = termo.trim()
    setErro('')

    if (busca.length < 2) {
      setResultados([])
      setBuscando(false)
      return
    }

    setResultados([])
    setBuscando(true)
    const safe = busca.replace(/[%,()]/g, ' ').replace(/\s+/g, ' ').trim()
    const pattern = '%' + safe + '%'
    const timer = window.setTimeout(async () => {
      const { data, error: searchError } = await supabase
        .from('clientes')
        .select('id,codigo,loja,razao_social,nome_fantasia,vendedor_id')
        .eq('ativo', true)
        .or('codigo.ilike.' + pattern + ',razao_social.ilike.' + pattern + ',nome_fantasia.ilike.' + pattern + ',cnpj_cpf.ilike.' + pattern)
        .order('razao_social')
        .limit(30)

      if (seq !== buscaSeq.current) return
      if (searchError) {
        setErro(searchError.message)
        setResultados([])
      } else {
        setResultados((data ?? []) as ClienteCarteira[])
      }
      setBuscando(false)
    }, 250)

    return () => window.clearTimeout(timer)
  }, [termo])

  function selecionar(item: ClienteCarteira) {
    setCliente(item)
    setNovoVendedorId('')
    setConfirmando(false)
    setErro('')
    setMensagem('')
  }

  async function transferir() {
    if (!cliente || !novoVendedorId || !destino || cliente.vendedor_id === novoVendedorId || salvando) return
    setSalvando(true)
    setErro('')
    setMensagem('')

    const { error: transferError } = await supabase.rpc('admin_transferir_cliente_carteira', {
      p_cliente_id: cliente.id,
      p_vendedor_novo_id: novoVendedorId,
    })

    setSalvando(false)
    setConfirmando(false)
    if (transferError) {
      setErro(transferError.message)
      return
    }

    setResultados((items) => items.map((item) => item.id === cliente.id ? { ...item, vendedor_id: novoVendedorId } : item))
    setCliente({ ...cliente, vendedor_id: novoVendedorId })
    setMensagem('Carteira de ' + cliente.razao_social + ' transferida para ' + destino.nome + '.')
  }

  return (
    <section className="form-card admin-wallet-card">
      <div className="section-title">
        <span>↔</span>
        <div>
          <strong>Transferir cliente de carteira</strong>
          <small>Pesquise o cliente, escolha o novo vendedor e confirme a alteração.</small>
        </div>
      </div>

      {erro && <div className="alert error" role="alert">{erro}</div>}
      {mensagem && <div className="alert success" role="status">{mensagem}</div>}

      <div className="field admin-wallet-search">
        <label htmlFor="admin-busca-cliente-carteira">Buscar cliente</label>
        <input
          id="admin-busca-cliente-carteira"
          value={termo}
          onChange={(event) => {
            setTermo(event.target.value)
            setCliente(null)
            setNovoVendedorId('')
            setConfirmando(false)
            setMensagem('')
          }}
          placeholder="Nome, código ou CNPJ"
          autoComplete="off"
          disabled={salvando}
        />
        <small className="field-help">
          {termo.trim().length < 2 ? 'Digite pelo menos 2 caracteres.' : buscando ? 'Buscando clientes...' : 'Até 30 clientes por busca.'}
        </small>
      </div>

      {resultados.length > 0 && (
        <div className="product-results admin-wallet-results" aria-label="Resultados da busca">
          {resultados.map((item) => {
            const vendedor = vendedores.find((entry) => entry.id === item.vendedor_id)
            return (
              <button type="button" key={item.id} aria-pressed={cliente?.id === item.id} disabled={salvando} onClick={() => selecionar(item)}>
                <strong>{item.codigo}{item.loja ? ' / ' + item.loja : ''} — {item.razao_social}</strong>
                <span>{item.nome_fantasia || 'Sem nome fantasia'} · Carteira atual: {vendedor?.nome || 'Sem vendedor'}</span>
              </button>
            )
          })}
        </div>
      )}
      {termo.trim().length >= 2 && !buscando && !resultados.length && !erro && (
        <p className="empty-cell">Nenhum cliente ativo encontrado.</p>
      )}

      {cliente && (
        <div className="admin-wallet-selection">
          <div className="form-grid">
            <div className="field">
              <label>Cliente selecionado</label>
              <div className="admin-wallet-value">{cliente.codigo}{cliente.loja ? ' / ' + cliente.loja : ''} — {cliente.razao_social}</div>
            </div>
            <div className="field">
              <label htmlFor="admin-novo-vendedor-carteira">Novo vendedor</label>
              <select id="admin-novo-vendedor-carteira" value={novoVendedorId} disabled={salvando} onChange={(event) => { setNovoVendedorId(event.target.value); setConfirmando(false) }}>
                <option value="">Selecione o vendedor</option>
                {vendedoresAtivos.map((item) => <option key={item.id} value={item.id}>{item.nome}{item.codigo_protheus ? ' · ' + item.codigo_protheus : ''}</option>)}
              </select>
            </div>
          </div>

          {novoVendedorId && novoVendedorId === cliente.vendedor_id && (
            <p className="field-help">Este cliente já está na carteira de {destino?.nome || 'este vendedor'}.</p>
          )}

          {novoVendedorId && novoVendedorId !== cliente.vendedor_id && !confirmando && (
            <button type="button" className="primary-button" disabled={!destino} onClick={() => setConfirmando(true)}>
              Preparar transferência
            </button>
          )}

          {confirmando && destino && (
            <div className="alert warning admin-wallet-confirmation" role="alert">
              <strong>Confirme a transferência</strong>
              <p>{cliente.razao_social}: {atual?.nome || 'sem vendedor'} → {destino.nome}. A alteração muda imediatamente a carteira visível para os vendedores.</p>
              <div className="admin-actions">
                <button type="button" className="primary-button" disabled={salvando} onClick={transferir}>{salvando ? 'Transferindo...' : 'Confirmar transferência'}</button>
                <button type="button" className="secondary-button" disabled={salvando} onClick={() => setConfirmando(false)}>Voltar</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
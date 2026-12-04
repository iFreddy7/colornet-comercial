import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { AdminUsuario, Filial, IntegracaoExecucao, UsuarioApp } from '../types'
import { Loading } from '../components/Loading'
import { AdminNovoUsuario } from '../components/AdminNovoUsuario'
import { AdminNovoVendedor } from '../components/AdminNovoVendedor'
import { AdminExportacao } from '../components/AdminExportacao'
import { AdminCarteiraClientes } from '../components/AdminCarteiraClientes'
import { dataHoraBrasilia } from '../lib/dataHora'
import { APP_ENV_LABEL, IS_PRODUCTION } from '../lib/env'
import { passwordLinkFailure } from '../lib/adminPasswordLink'

type Vendedor = { id: string; codigo_protheus: string | null; nome: string; email: string | null; ativo: boolean }

function rel<T>(value: T | T[] | null): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

const dataHora = dataHoraBrasilia

export function Admin({ usuario }: { usuario: UsuarioApp }) {
  const [aba, setAba] = useState('usuarios')
  const [usuarios, setUsuarios] = useState<AdminUsuario[]>([])
  const [vendedores, setVendedores] = useState<Vendedor[]>([])
  const [filiais, setFiliais] = useState<Filial[]>([])
  const [integracoes, setIntegracoes] = useState<IntegracaoExecucao[]>([])
  const [clientesSemVendedor, setClientesSemVendedor] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [gerandoLinkId, setGerandoLinkId] = useState<string | null>(null)
  const linkEmAndamento = useRef(false)
  const [semAcesso, setSemAcesso] = useState<AdminUsuario | null>(null)
  const [linkSenha, setLinkSenha] = useState<{ nome: string; email: string; link: string } | null>(null)

  useEffect(() => { if (usuario.perfil === 'ADMIN' && usuario.ativo) carregar() }, [usuario.id, usuario.perfil, usuario.ativo])

  async function carregar() {
    setCarregando(true)
    setErro('')

    const [u, v, i, c, f] = await Promise.all([
      supabase.from('usuarios').select(`id,nome,email,perfil,vendedor_id,ativo,vendedores(nome,codigo_protheus)`).order('nome'),
      supabase.from('vendedores').select('id,codigo_protheus,nome,email,ativo').order('nome'),
      supabase.from('integracao_execucoes').select('*').order('criado_em', { ascending: false }).limit(30),
      supabase.from('clientes').select('id', { count: 'exact', head: true }).is('vendedor_id', null),
      supabase.from('filiais').select('id,codigo,nome,uf').order('nome'),
    ])

    const firstError = u.error || v.error || i.error || c.error || f.error
    if (firstError) setErro(firstError.message)

    setUsuarios((u.data ?? []) as AdminUsuario[])
    setVendedores((v.data ?? []) as Vendedor[])
    setFiliais((f.data ?? []) as Filial[])
    setIntegracoes((i.data ?? []) as IntegracaoExecucao[])
    setClientesSemVendedor(c.count ?? 0)
    setCarregando(false)
  }

  function alterarLocal(id: string, patch: Partial<AdminUsuario>) {
    setUsuarios((atuais) => atuais.map((u) => u.id === id ? { ...u, ...patch } : u))
  }

  async function salvarUsuario(alvo: AdminUsuario) {
    setSalvandoId(alvo.id)
    setErro('')
    setMensagem('')

    const { error } = await supabase.rpc('admin_atualizar_usuario', {
      p_usuario_id: alvo.id,
      p_perfil: alvo.perfil,
      p_vendedor_id: alvo.vendedor_id || null,
      p_ativo: alvo.ativo,
    })

    setSalvandoId(null)
    if (error) { setErro(error.message); return }
    setMensagem(`Acesso de ${alvo.nome || alvo.email} atualizado.`)
    await carregar()
  }

  async function gerarLinkSenha(alvo: AdminUsuario, criarAcesso = false) {
    if (!alvo.email || linkEmAndamento.current) return
    linkEmAndamento.current = true
    setErro('')
    setMensagem('')
    setLinkSenha(null)
    setSemAcesso(null)
    setGerandoLinkId(alvo.id)
    try {
      const { data, error } = await supabase.functions.invoke('admin-gerar-link-senha', {
        body: { usuario_id: alvo.id, ...(criarAcesso ? { criar_acesso: true, email_confirmacao: alvo.email } : {}) },
      })
      if (error) {
        const failure = await passwordLinkFailure(error)
        setErro(failure.message)
        if (failure.canCreateAccess && !IS_PRODUCTION) setSemAcesso(alvo)
        return
      }
      if (!data?.link) {
        setErro(data?.erro || 'O serviço não retornou o link de redefinição.')
        return
      }
      setLinkSenha({ nome: data.nome || alvo.nome || 'Usuário', email: data.email || alvo.email, link: data.link })
      setMensagem(`${data.acesso_criado ? 'Acesso criado. ' : ''}Link temporário gerado para ${data.email || alvo.email}.`)
    } catch {
      setErro('Não foi possível concluir a solicitação. Verifique sua conexão e tente novamente.')
    } finally {
      linkEmAndamento.current = false
      setGerandoLinkId(null)
    }
  }

  async function copiarLinkSenha() {
    if (!linkSenha?.link) return
    try {
      await navigator.clipboard.writeText(linkSenha.link)
      setMensagem('Link copiado. Envie somente ao usuário correto.')
    } catch {
      setErro('Não foi possível copiar automaticamente. Selecione o link e copie manualmente.')
    }
  }

  const stats = useMemo(() => ({
    ativos: usuarios.filter((u) => u.ativo).length,
    admins: usuarios.filter((u) => u.ativo && u.perfil === 'ADMIN').length,
    vendedoresSemVinculo: usuarios.filter((u) => u.ativo && u.perfil === 'VENDEDOR' && !u.vendedor_id).length,
  }), [usuarios])

  if (usuario.perfil !== 'ADMIN' || !usuario.ativo) return <div className="alert error">Acesso restrito a ADMIN ativo.</div>
  if (carregando) return <section className="page admin-page"><Loading texto="Carregando administração..." /></section>

  return (
    <section className="page admin-page">
      <div className="page-header">
        <div>
          <span className="eyebrow">ADMINISTRAÇÃO • {APP_ENV_LABEL}</span>
          <h1>Painel ADMIN</h1>
          <p>Cadastro de usuários, vendedores, vínculos, relatórios e acompanhamento das integrações.</p>
        </div>
        <button className="secondary-button" onClick={carregar}>Atualizar</button>
      </div>

      {erro && <div className="alert error" role="alert">{erro}</div>}
      {mensagem && <div className="alert success" role="status">{mensagem}</div>}
      {semAcesso && (
        <div className="form-card password-link-card" role="region" aria-label="Criar acesso na homologação">
          <strong>Criar acesso para {semAcesso.nome || semAcesso.email}</strong>
          <p>O acesso será criado para {semAcesso.email}, preservando o perfil e os vínculos deste cadastro. A própria pessoa definirá a senha pelo link.</p>
          <div className="admin-actions">
            <button className="primary-button" disabled={gerandoLinkId !== null} onClick={() => gerarLinkSenha(semAcesso, true)}>Criar acesso e gerar link</button>
            <button className="secondary-button" onClick={() => setSemAcesso(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {linkSenha && (
        <div className="form-card password-link-card">
          <div className="section-title">
            <span>🔑</span>
            <div>
              <strong>Link temporário de redefinição</strong>
              <small>{linkSenha.nome} • {linkSenha.email}</small>
            </div>
          </div>
          <div className="password-link-warning">
            Este link permite trocar a senha da conta. Compartilhe somente com o usuário correto e evite deixá-lo salvo em conversas públicas.
          </div>
          <div className="password-link-row">
            <input value={linkSenha.link} readOnly aria-label="Link temporário de redefinição de senha" />
            <button className="primary-button" onClick={copiarLinkSenha}>Copiar link</button>
            <button className="secondary-button" onClick={() => setLinkSenha(null)}>Fechar</button>
          </div>
        </div>
      )}

      <div className="admin-stats">
        <div className="stat-card"><span>Usuários ativos</span><strong>{stats.ativos}</strong></div>
        <div className="stat-card"><span>ADMINs</span><strong>{stats.admins}</strong></div>
        <div className="stat-card"><span>Vendedores sem vínculo</span><strong>{stats.vendedoresSemVinculo}</strong></div>
        <div className="stat-card"><span>Clientes sem vendedor</span><strong>{clientesSemVendedor}</strong></div>
      </div>

      <nav className="portal-tabs" aria-label="Seções da administração">
        {[['usuarios', 'Usuários'], ['vendedores', 'Vendedores'], ['carteiras', 'Carteiras'], ['relatorios', 'Relatórios'], ['integracoes', 'Integrações']].map(([id, titulo]) =>
          <button type="button" key={id} aria-pressed={aba === id} aria-controls={'admin-' + id} onClick={() => setAba(id)}>{titulo}</button>)}
      </nav>
      <div id="admin-vendedores" hidden={aba !== 'vendedores'}>
        <AdminNovoVendedor onCriado={async (texto) => { setMensagem(texto); await carregar() }} />
        <div className="form-card"><h2>Vendedores cadastrados</h2><div className="vendor-directory">{vendedores.map(v =>
          <div key={v.id}><strong>{v.nome}</strong><small>{v.codigo_protheus || 'Sem código'} · {v.ativo ? 'Ativo' : 'Inativo'}</small></div>)}</div></div>
      </div>
      <div id="admin-carteiras" hidden={aba !== 'carteiras'}>
        <AdminCarteiraClientes vendedores={vendedores} />
      </div>
      <div id="admin-relatorios" hidden={aba !== 'relatorios'}><AdminExportacao vendedores={vendedores} filiais={filiais} /></div>
      <div id="admin-usuarios" hidden={aba !== 'usuarios'}>
      <AdminNovoUsuario vendedores={vendedores} onCriado={async (texto) => { setMensagem(texto); await carregar() }} />
      <div className="form-card">
        <div className="section-title"><span>1</span><div><strong>Usuários</strong><small>Gerencie o perfil e a carteira de cada usuário.</small></div></div>
        <div className="table-scroll">
          <table className="admin-users-table">
            <thead><tr><th>Usuário</th><th>Perfil</th><th>Vendedor vinculado</th><th>Ativo</th><th>Ações</th></tr></thead>
            <tbody>
              {usuarios.map((item) => {
                const vend = rel(item.vendedores)
                return (
                  <tr key={item.id}>
                    <td data-label="Usuário"><strong>{item.nome || 'Sem nome'}</strong><small>{item.email || '—'}</small></td>
                    <td data-label="Perfil">
                      <select aria-label={"Perfil de " + (item.nome || item.email)} value={item.perfil} onChange={(e) => alterarLocal(item.id, { perfil: e.target.value as AdminUsuario['perfil'] })}>
                        <option value="VENDEDOR">VENDEDOR</option><option value="GERENTE">GERENTE</option><option value="DIRETOR">DIRETOR</option><option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                    <td data-label="Vendedor vinculado">
                      <select aria-label={"Vendedor de " + (item.nome || item.email)} value={item.vendedor_id || ''} onChange={(e) => alterarLocal(item.id, { vendedor_id: e.target.value || null })}>
                        <option value="">Sem vínculo</option>
                        {vendedores.filter(v => v.ativo || v.id === item.vendedor_id).map((v) => <option key={v.id} value={v.id}>{v.nome}{v.codigo_protheus ? ` • ${v.codigo_protheus}` : ''}{v.ativo ? '' : ' (inativo)'}</option>)}
                      </select>
                      {vend && <small>Atual: {vend.nome}</small>}
                    </td>
                    <td data-label="Ativo"><label className="switch-line"><input aria-label={"Acesso ativo de " + (item.nome || item.email)} type="checkbox" checked={item.ativo} onChange={(e) => alterarLocal(item.id, { ativo: e.target.checked })}/><span>{item.ativo ? 'Sim' : 'Não'}</span></label></td>
                    <td data-label="Ações"><div className="admin-actions"><button className="primary-button compact-button" disabled={salvandoId === item.id || gerandoLinkId !== null} onClick={() => salvarUsuario(item)}>{salvandoId === item.id ? 'Salvando...' : 'Salvar'}</button><button className="secondary-button compact-button" disabled={gerandoLinkId !== null || !item.ativo || !item.email} onClick={() => gerarLinkSenha(item)}>{gerandoLinkId === item.id ? 'Gerando...' : 'Gerar link de senha'}</button></div></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      </div>
      <div id="admin-integracoes" hidden={aba !== 'integracoes'} className="form-card">
        <div className="section-title"><span>2</span><div><strong>Integrações por e-mail</strong><small>Últimas leituras de estoque, preços e previsão.</small></div></div>
        <div className="integration-legend"><span className="badge neutral">DRY RUN = não altera dados</span><span className="badge success">APLICADO = atualizou os dados</span></div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Data</th><th>Tipo</th><th>Arquivo</th><th>Modo</th><th>Status</th><th>Linhas</th><th>Pendências</th></tr></thead>
            <tbody>
              {integracoes.map((item) => <tr key={item.id}><td>{dataHora(item.criado_em)}</td><td><strong>{item.tipo}</strong><small>{item.remetente || '—'}</small></td><td>{item.arquivo || item.assunto || '—'}</td><td>{item.modo}</td><td><span className={item.status.includes('OK') || item.status === 'APLICADO' ? 'badge success' : item.status === 'ERRO' ? 'badge warning' : 'badge neutral'}>{item.status}</span></td><td>{item.linhas_aplicadas}/{item.linhas_total}</td><td>{item.pendencias}</td></tr>)}
              {!integracoes.length && <tr><td colSpan={7} className="empty-cell">Nenhum teste de integração recebido ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}

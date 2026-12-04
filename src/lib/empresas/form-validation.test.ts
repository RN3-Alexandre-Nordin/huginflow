import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { validateEmpresaCadastro } from './form-validation'

const valid = {
  nome: 'Atlas Ltda',
  tipo_societario: 'ltda',
  cnpj: '11.444.777/0001-61',
  email: '',
  telefone: '(11) 99999-0000',
  endereco: 'Rua A, 10',
  financeiro_email: '',
  responsavel_nome: 'Ana',
  responsavel_cpf: '529.982.247-25',
  responsavel_nacionalidade: 'brasileiro(a)',
  responsavel_estado_civil: 'solteiro',
  responsavel_profissao: 'administradora',
  responsavel_cargo: 'sócia',
  responsavel_email: 'ana@atlas.com',
  responsavel_telefone: '(11) 98888-0000',
}

describe('validateEmpresaCadastro', () => {
  it('aceita cadastro completo', () => {
    assert.equal(validateEmpresaCadastro(valid).length, 0)
  })

  it('lista pendências de abas ocultas sem lista fixa', () => {
    const issues = validateEmpresaCadastro({
      ...valid,
      telefone: '',
      endereco: ' ',
      responsavel_nome: '',
      responsavel_cpf: '',
      responsavel_estado_civil: '',
      responsavel_profissao: '',
      responsavel_cargo: '',
      responsavel_email: '',
      responsavel_telefone: '',
    })
    const contato = issues.filter((i) => i.section === 'contato')
    const rep = issues.filter((i) => i.section === 'representante')
    assert.equal(contato.length, 2)
    assert.equal(rep.length, 7)
    assert.equal(issues[0].section, 'contato')
  })

  it('rejeita CNPJ, CPF e e-mail inválidos com mensagem específica', () => {
    const issues = validateEmpresaCadastro({
      ...valid,
      cnpj: '11.111.111/1111-11',
      responsavel_cpf: '111.111.111-11',
      responsavel_email: 'sem-arroba',
    })
    assert.deepEqual(
      issues.map((i) => i.message),
      ['O CNPJ informado é inválido.', 'O CPF informado é inválido.', 'Informe um e-mail válido.'],
    )
  })
})

package br.com.vitrinebauru.plataforma.seguranca;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.jwk.source.ImmutableSecret;
import com.nimbusds.jose.proc.BadJOSEException;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimNames;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.time.Clock;
import java.util.Date;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Emite e confere o token de acesso.
 *
 * <p>O token é curto (quinze minutos por padrão) e não pode ser revogado, que
 * é o preço de não consultar o banco a cada requisição. Quem revoga acesso é a
 * renovação: o refresh fica no banco, e derrubar a sessão é apagar a linha
 * dele. Por isso a validade do acesso precisa ser curta o bastante para a
 * janela entre revogar e o token morrer não importar.
 *
 * <p>O papel viaja dentro do token. Isso permite o catálogo autorizar sem
 * chamar o cadastro. Como o token é assinado, adulterar o papel exige o
 * segredo, que só os serviços tem.
 *
 * <p>Só HS256 é aceito, venha o que vier no cabeçalho do token. Token sem
 * assinatura ou cifrado (JWE) é recusado antes de qualquer leitura.
 */
@Component
public class EmissorDeToken {

    private static final JWSAlgorithm ALGORITMO = JWSAlgorithm.HS256;
    private static final String EMISSOR = "vitrine-bauru";
    private static final String CAMPO_PAPEL = "papel";
    private static final String CAMPO_EMAIL = "email";
    private static final String CAMPO_EMPREENDEDOR = "empreendedor";

    private final MACSigner assinador;
    private final DefaultJWTProcessor<SecurityContext> conferente;
    private final PropriedadesDeSeguranca propriedades;
    private final Clock relogio;

    public EmissorDeToken(PropriedadesDeSeguranca propriedades, Clock relogio) {
        this.propriedades = propriedades;
        this.relogio = relogio;
        byte[] chave = propriedades.segredo().getBytes(StandardCharsets.UTF_8);
        this.assinador = criarAssinador(chave);
        this.conferente = criarConferente(chave, relogio);
    }

    public String emitir(UsuarioAutenticado usuario) {
        var agora = relogio.instant();
        var expiracao = agora.plus(propriedades.duracaoDoAcesso());

        var token = new SignedJWT(new JWSHeader(ALGORITMO), new JWTClaimsSet.Builder()
                .issuer(EMISSOR)
                .subject(usuario.id().toString())
                .claim(CAMPO_EMAIL, usuario.email())
                .claim(CAMPO_PAPEL, usuario.papel().name())
                .claim(CAMPO_EMPREENDEDOR,
                        usuario.empreendedorId() == null ? null : usuario.empreendedorId().toString())
                .issueTime(Date.from(agora))
                .expirationTime(Date.from(expiracao))
                .build());
        try {
            token.sign(assinador);
        } catch (JOSEException e) {
            throw new IllegalStateException("Falha ao assinar o token", e);
        }
        return token.serialize();
    }

    /**
     * @return o usuário do token, ou vazio se o token for inválido, expirado,
     *         adulterado ou de outro emissor. Não levanta exceção de propósito:
     *         token inválido é situação esperada num endpoint público, e não
     *         acidente digno de pilha de erro no log.
     */
    public Optional<UsuarioAutenticado> ler(String token) {
        try {
            var conteudo = conferente.process(token, null);
            String empreendedor = conteudo.getStringClaim(CAMPO_EMPREENDEDOR);

            return Optional.of(new UsuarioAutenticado(
                    UUID.fromString(conteudo.getSubject()),
                    conteudo.getStringClaim(CAMPO_EMAIL),
                    Papel.valueOf(conteudo.getStringClaim(CAMPO_PAPEL)),
                    empreendedor == null ? null : UUID.fromString(empreendedor)));

        } catch (ParseException | BadJOSEException | JOSEException | IllegalArgumentException e) {
            return Optional.empty();
        }
    }

    private static MACSigner criarAssinador(byte[] chave) {
        try {
            return new MACSigner(chave);
        } catch (JOSEException e) {
            throw new IllegalArgumentException("Segredo do token inválido", e);
        }
    }

    private static DefaultJWTProcessor<SecurityContext> criarConferente(byte[] chave, Clock relogio) {
        var campos = new DefaultJWTClaimsVerifier<SecurityContext>(
                new JWTClaimsSet.Builder().issuer(EMISSOR).build(),
                Set.of(JWTClaimNames.SUBJECT, JWTClaimNames.EXPIRATION_TIME, CAMPO_PAPEL)) {
            @Override
            protected Date currentTime() {
                return Date.from(relogio.instant());
            }
        };
        campos.setMaxClockSkew(0);

        var conferente = new DefaultJWTProcessor<SecurityContext>();
        conferente.setJWSKeySelector(new JWSVerificationKeySelector<>(ALGORITMO, new ImmutableSecret<>(chave)));
        conferente.setJWTClaimsSetVerifier(campos);
        return conferente;
    }
}

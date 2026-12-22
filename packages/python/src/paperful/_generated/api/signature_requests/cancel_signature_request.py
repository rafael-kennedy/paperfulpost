from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx2

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.error import Error
from ...models.signature_request import SignatureRequest
from typing import cast



def _get_kwargs(
    id: str,

) -> dict[str, Any]:
    

    

    

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/v1/signature_requests/{id}/cancel".format(id=quote(str(id), safe=""),),
    }


    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> Error | SignatureRequest | None:
    if response.status_code == 200:
        response_200 = SignatureRequest.from_dict(response.json())



        return response_200

    if 400 <= response.status_code <= 499:
        response_4xx = Error.from_dict(response.json())



        return response_4xx

    if 500 <= response.status_code <= 599:
        response_5xx = Error.from_dict(response.json())



        return response_5xx

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(*, client: AuthenticatedClient | Client, response: httpx2.Response) -> Response[Error | SignatureRequest]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Response[Error | SignatureRequest]:
    """ Cancel a signature request

     Revokes the signer and PDF links and refunds every line not yet settled, except the creation fee,
    which settles. Only while awaiting the signer or requiring action; a mailed request at status_detail
    printing only once the printer has accepted its letter (until then cancel answers
    request_not_cancelable; retry in a few minutes). A request that expires with nothing returned is
    refunded the same way.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        id=id,

    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)

def sync(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Error | SignatureRequest | None:
    """ Cancel a signature request

     Revokes the signer and PDF links and refunds every line not yet settled, except the creation fee,
    which settles. Only while awaiting the signer or requiring action; a mailed request at status_detail
    printing only once the printer has accepted its letter (until then cancel answers
    request_not_cancelable; retry in a few minutes). A request that expires with nothing returned is
    refunded the same way.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return sync_detailed(
        id=id,
client=client,

    ).parsed

async def asyncio_detailed(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Response[Error | SignatureRequest]:
    """ Cancel a signature request

     Revokes the signer and PDF links and refunds every line not yet settled, except the creation fee,
    which settles. Only while awaiting the signer or requiring action; a mailed request at status_detail
    printing only once the printer has accepted its letter (until then cancel answers
    request_not_cancelable; retry in a few minutes). A request that expires with nothing returned is
    refunded the same way.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        id=id,

    )

    response = await client.get_async_httpx_client().request(
        **kwargs
    )

    return _build_response(client=client, response=response)

async def asyncio(
    id: str,
    *,
    client: AuthenticatedClient | Client,

) -> Error | SignatureRequest | None:
    """ Cancel a signature request

     Revokes the signer and PDF links and refunds every line not yet settled, except the creation fee,
    which settles. Only while awaiting the signer or requiring action; a mailed request at status_detail
    printing only once the printer has accepted its letter (until then cancel answers
    request_not_cancelable; retry in a few minutes). A request that expires with nothing returned is
    refunded the same way.

    Args:
        id (str):  Example: sr_2MqT8wY4hFz.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx2.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return (await asyncio_detailed(
        id=id,
client=client,

    )).parsed

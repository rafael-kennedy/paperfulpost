from http import HTTPStatus
from typing import Any, cast
from urllib.parse import quote

import httpx

from ...client import AuthenticatedClient, Client
from ...types import Response, UNSET
from ... import errors

from ...models.error import Error
from ...models.signature_request import SignatureRequest
from ...models.signature_request_create import SignatureRequestCreate
from ...types import UNSET, Unset
from typing import cast



def _get_kwargs(
    *,
    body:    SignatureRequestCreate  |     SignatureRequestCreate  | Unset = UNSET,

) -> dict[str, Any]:
    headers: dict[str, Any] = {}


    

    

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/v1/signature_requests",
    }

    if isinstance(body, SignatureRequestCreate):
        
        if not isinstance(body, Unset):
            _kwargs["json"] = body.to_dict()

        headers["Content-Type"] = "application/json"
    if isinstance(body, SignatureRequestCreate):
        if not isinstance(body, Unset):
            _kwargs["files"] = body.to_multipart()

        headers["Content-Type"] = "multipart/form-data; boundary=+++"

    _kwargs["headers"] = headers
    return _kwargs



def _parse_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Error | SignatureRequest | None:
    if response.status_code == 201:
        response_201 = SignatureRequest.from_dict(response.json())



        return response_201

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


def _build_response(*, client: AuthenticatedClient | Client, response: httpx.Response) -> Response[Error | SignatureRequest]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient | Client,
    body:    SignatureRequestCreate  |     SignatureRequestCreate  | Unset = UNSET,

) -> Response[Error | SignatureRequest]:
    """ Create a signature request

     Send file as a file_ ID, an https URL, or (multipart) the PDF itself: at most 100 MB (15 MB for a
    file with scripts, attachments, a signature or a damaged structure) and 30 pages. Charged at create
    from the page count.

    Args:
        body (SignatureRequestCreate | Unset):
        body (SignatureRequestCreate | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        body=body,

    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)

def sync(
    *,
    client: AuthenticatedClient | Client,
    body:    SignatureRequestCreate  |     SignatureRequestCreate  | Unset = UNSET,

) -> Error | SignatureRequest | None:
    """ Create a signature request

     Send file as a file_ ID, an https URL, or (multipart) the PDF itself: at most 100 MB (15 MB for a
    file with scripts, attachments, a signature or a damaged structure) and 30 pages. Charged at create
    from the page count.

    Args:
        body (SignatureRequestCreate | Unset):
        body (SignatureRequestCreate | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return sync_detailed(
        client=client,
body=body,

    ).parsed

async def asyncio_detailed(
    *,
    client: AuthenticatedClient | Client,
    body:    SignatureRequestCreate  |     SignatureRequestCreate  | Unset = UNSET,

) -> Response[Error | SignatureRequest]:
    """ Create a signature request

     Send file as a file_ ID, an https URL, or (multipart) the PDF itself: at most 100 MB (15 MB for a
    file with scripts, attachments, a signature or a damaged structure) and 30 pages. Charged at create
    from the page count.

    Args:
        body (SignatureRequestCreate | Unset):
        body (SignatureRequestCreate | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Error | SignatureRequest]
     """


    kwargs = _get_kwargs(
        body=body,

    )

    response = await client.get_async_httpx_client().request(
        **kwargs
    )

    return _build_response(client=client, response=response)

async def asyncio(
    *,
    client: AuthenticatedClient | Client,
    body:    SignatureRequestCreate  |     SignatureRequestCreate  | Unset = UNSET,

) -> Error | SignatureRequest | None:
    """ Create a signature request

     Send file as a file_ ID, an https URL, or (multipart) the PDF itself: at most 100 MB (15 MB for a
    file with scripts, attachments, a signature or a damaged structure) and 30 pages. Charged at create
    from the page count.

    Args:
        body (SignatureRequestCreate | Unset):
        body (SignatureRequestCreate | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Error | SignatureRequest
     """


    return (await asyncio_detailed(
        client=client,
body=body,

    )).parsed
